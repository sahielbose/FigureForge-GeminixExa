import "dotenv/config";
import { geminiJson } from "../lib/gemini";

const schema = {
  type: "object",
  properties: {
    concepts: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, threeDPrompt: { type: "string" } },
        required: ["name", "threeDPrompt"],
      },
    },
  },
  required: ["concepts"],
};

geminiJson<{ concepts: { name: string; threeDPrompt: string }[] }>(
  "You design original figurines. Never reference a named character, franchise or trademark.",
  'Evidence: forum users repeatedly ask for "chunky flexi desk creatures" that nobody sells. Give 2 original concepts with a text-to-3D prompt each.',
  schema
).then((r) => {
  console.log("structured output OK:", r.concepts.length, "concepts");
  for (const c of r.concepts) console.log(` - ${c.name}: ${c.threeDPrompt.slice(0, 90)}…`);
}).catch((e) => { console.error("GEMINI FAILED:", e.message); process.exit(1); });
