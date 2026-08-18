import "dotenv/config";
import { generateMesh } from "../lib/hunyuan";
const prompt = process.argv[2] ?? "a chunky round ceramic desk creature figurine, single centered subject, full object in frame, simple solid form, minimal thin protrusions, flat stable base, no floating parts";
generateMesh(prompt, "clitest", (m) => console.log("  ", m))
  .then((r) => console.log(`OK ${r.meshUrl} ${(r.bytes/1e6).toFixed(1)}MB cached=${r.cached} ${r.seconds.toFixed(1)}s`))
  .catch((e) => { console.error("HUNYUAN FAILED:", e.message); process.exit(1); });
