// Public interface of the tierlists module. Everything else in
// modules/tierlists/ is private implementation — same convention as
// modules/murals/index.ts and modules/arena/index.ts.

export { tierlistsPlugin as registerTierlistsModule, deleteTierlistsUserData, findTierlistByVoteCode, findTierlist, adminDeleteTierlist } from "./plugin.js";
// Cross-module getter for murals' shared-mural route — see plugin.ts's
// getTierlistsPublicApi for why this opens its own connection instead of
// riding on the plugin's own composition.
export { getTierlistsPublicApi } from "./plugin.js";
export type { TierlistsPublicApi } from "./service.js";
import { createTierlistGameSource } from "./adapters/communityGameSource.js";
import { getTierlistsPublicApi } from "./plugin.js";
import type { GameSource } from "../community/index.js";

let cachedGameSource: GameSource<"tierlist"> | null = null;

export function getTierlistGameSource(): GameSource<"tierlist"> {
  return (cachedGameSource ??= createTierlistGameSource(getTierlistsPublicApi()));
}
