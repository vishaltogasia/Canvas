/**
 * Quick connectivity test for the Infinall LLM Gateway.
 * Run from project root: node scripts/test-infinall.js
 */
const { default: OpenAI } = require("openai");
const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const API_KEY = process.env.INFINALL_API_KEY;

if (!API_KEY) {
  console.error("❌ INFINALL_API_KEY is not set in .env");
  process.exit(1);
}

console.log(`✅ INFINALL_API_KEY is set (${API_KEY.slice(0, 6)}...${API_KEY.slice(-4)})`);

const client = new OpenAI({
  apiKey: API_KEY,
  baseURL: "https://llm.ganeshnayak.in/v1",
  timeout: 180000,
});

async function main() {
  // Test 1: List models
  console.log("\n--- Test 1: Listing available models ---");
  try {
    const models = await client.models.list();
    const modelList = [];
    for await (const model of models) {
      modelList.push(model.id);
    }
    if (modelList.length === 0) {
      console.warn("⚠️  No models returned — key may have limited access.");
    } else {
      console.log(`✅ Available models: ${modelList.join(", ")}`);
      const hasImageModel = modelList.some((m) => m.includes("gpt-image"));
      if (hasImageModel) {
        console.log("✅ gpt-image model found — image generation will work.");
      } else {
        console.warn("⚠️  No gpt-image model found in list — image generation may fail.");
      }
    }
  } catch (err) {
    console.error(`❌ Model listing failed: ${err.message}`);
    if (err.status === 401) {
      console.error("   → API key is invalid or expired.");
      process.exit(1);
    }
  }

  // Test 2: Generate a tiny test image
  console.log("\n--- Test 2: Image generation (gpt-image-2, low quality) ---");
  console.log("   (This may take ~30s...)");
  try {
    const startTime = Date.now();
    const resp = await client.images.generate({
      model: "gpt-image-2",
      prompt: "a plain blue circle on a white background",
      n: 1,
      size: "1024x1024",
      quality: "low",
    });
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

    const b64 = resp.data?.[0]?.b64_json;
    if (b64) {
      const sizeKB = (Buffer.from(b64, "base64").length / 1024).toFixed(1);
      console.log(`✅ Image generated successfully in ${elapsed}s (${sizeKB} KB)`);
    } else if (resp.data?.[0]?.url) {
      console.log(`✅ Image generated (URL response) in ${elapsed}s`);
    } else {
      console.warn(
        `⚠️  Response received but no image data found. Response keys: ${JSON.stringify(Object.keys(resp.data?.[0] ?? {}))}`
      );
    }
  } catch (err) {
    console.error(`❌ Image generation failed: ${err.message}`);
    if (err.status === 400) {
      console.error("   → Model name may be incorrect or not accessible with this key.");
    } else if (err.status === 401) {
      console.error("   → API key is invalid or expired.");
    } else if (err.status === 429) {
      console.error("   → Rate/budget limit hit.");
    }
  }

  console.log("\n--- All tests complete ---");
}

main();
