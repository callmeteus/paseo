export {
  HOMOLOG_BRANCH,
  HOMOLOG_PASEO_REMOTE,
  HOMOLOG_SRC_DIRNAME,
  HomologDirtyTreeError,
  cloneHomologCheckout,
  currentBranchName,
  fastForwardHomologCheckout,
  homologSrcDirectory,
  localCommitDate,
  localHeadSha,
  lsRemoteSha,
  parseLsRemoteSha,
  sameCommit,
  shortSha,
  updateHomologCheckoutIfNeeded,
  type HomologGitCommand,
  type HomologGitRunner,
} from "./git-checkout.js";
export {
  COMMIT_STAMP_FILENAME,
  parseCommitStamp,
  readAvailableCommitStamp,
  readCommitStampFile,
  type CommitStamp,
} from "./stamp.js";
export { isHomologChannel, resolveHomologUpdateChannel } from "./channel.js";
