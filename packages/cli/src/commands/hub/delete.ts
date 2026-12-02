import { confirm, isCancel } from "@clack/prompts";
import type { Command } from "commander";
import { withOutput, type OutputSchema, type SingleResult } from "../../output/index.js";
import { addJsonOption } from "../../utils/command-options.js";
import { resolveHubCredential, resolveHubOrigin } from "./authority.js";
import type { HubCredentialStore } from "./credentials.js";
import { HubCommandError } from "./error.js";
import { addHubResolutionHelp } from "./help.js";
import type { HubHttpClient } from "./hub-client/index.js";
import { reportHubProgress, type HubReporter } from "./reporter.js";

const TRIGGER_NAME = /^[a-z][a-z0-9_-]*$/u;

interface HubDeleteResult {
  name: string;
  deleted: true;
  origin: string;
}

const schema: OutputSchema<HubDeleteResult> = {
  idField: "name",
  columns: [
    { header: "TRIGGER", field: "name" },
    { header: "DELETED", field: "deleted" },
    { header: "HUB", field: "origin" },
  ],
};

export interface HubDeleteOptions {
  hub?: string;
  apiKey?: string;
  yes?: boolean;
  json?: boolean;
}

export interface HubDeleteDependencies {
  env: Readonly<Record<string, string | undefined>>;
  credentials: HubCredentialStore;
  hub: Pick<HubHttpClient, "deleteTrigger">;
  reporter: HubReporter;
  isInteractive(): boolean;
  confirmDelete(name: string, origin: string): Promise<boolean>;
}

export async function runHubDelete(
  name: string,
  options: HubDeleteOptions,
  dependencies: HubDeleteDependencies,
): Promise<SingleResult<HubDeleteResult>> {
  if (!TRIGGER_NAME.test(name)) {
    throw new HubCommandError(
      "HUB_TRIGGER_NAME_INVALID",
      `"${name}" is not a trigger name. Use the document's own name, such as slack-help.`,
    );
  }
  const resolution = {
    options: { origin: options.hub, apiKey: options.apiKey },
    env: dependencies.env,
    credentials: dependencies.credentials,
  };
  const origin = resolveHubOrigin(resolution);
  const credential = resolveHubCredential({ ...resolution, origin });
  const mayPrompt = options.json !== true && dependencies.isInteractive();
  if (options.yes !== true) {
    if (!mayPrompt) {
      throw new HubCommandError(
        "HUB_DELETE_CONFIRMATION_REQUIRED",
        `Refusing to delete ${name} from ${origin} without --yes.`,
      );
    }
    if (!(await dependencies.confirmDelete(name, origin))) {
      throw new HubCommandError("HUB_DELETE_CANCELLED", `Deletion of ${name} cancelled.`);
    }
  }
  reportHubProgress(dependencies.reporter, options, `Deleting trigger ${name} from ${origin}`);
  const deleted = await dependencies.hub.deleteTrigger(origin, credential, name);
  return {
    type: "single",
    data: { ...deleted, origin },
    schema,
  };
}

export function addHubDeleteCommand(parent: Command, dependencies: HubDeleteDependencies): void {
  addJsonOption(
    addHubResolutionHelp(
      parent
        .command("delete")
        .description("Delete one trigger from Hub")
        .argument("<name>", "Trigger name, as written in its YAML document")
        .option("--hub <origin>", "Paseo Hub origin")
        .option("--api-key <secret>", "Organization API key")
        .option("--yes", "Delete without asking for confirmation"),
    ),
  ).action(
    withOutput(async (...args) => {
      const name = args[0] as string;
      const options = args.at(-2) as HubDeleteOptions;
      return runHubDelete(name, options, dependencies);
    }),
  );
}

export const productionDeletePrompt = {
  isInteractive(): boolean {
    return Boolean(process.stdin.isTTY && process.stdout.isTTY);
  },
  async confirmDelete(name: string, origin: string): Promise<boolean> {
    const answer = await confirm({
      message: `Delete trigger ${name} from ${origin}?`,
      initialValue: false,
    });
    return !isCancel(answer) && answer;
  },
};
