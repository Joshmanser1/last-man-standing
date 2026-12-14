import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: ["src/lib/xPixel.ts"], bundle: true, write: false, platform: "node", format: "cjs", logLevel: "silent" });
const module = { exports: {} };
new Function("module", "exports", outputFiles[0].text)(module, module.exports);
const pixel = module.exports;
pixel.initializeXPixel();
await pixel.trackXFirstPick({ id: "pick-1", first_pick_submitted: true });
assert.equal(pixel.xPixelInitialized(), false);
assert.equal(pixel.advertisingTrackingInitialized(), false);
console.log("PASS: X initialization and first-pick reporting remain disabled.");
