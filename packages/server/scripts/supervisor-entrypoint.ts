import { enableCompileCache } from "../src/server/compile-cache.js";

enableCompileCache(process.env);
// Dynamic, so the supervisor's modules compile after the cache is on.
const { closeInheritedProfileFds } = await import("../src/utils/close-inherited-fds.js");
closeInheritedProfileFds(process.env.PASEO_CLOSE_INHERITED_FDS_UNDER);
await import("./supervisor-main.js");
