const { default: OpenAI, toFile } = require("openai");
const dotenv = require("dotenv");
const path = require("path");
const sharp = require("sharp");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

const API_KEY = process.env.INFINALL_API_KEY;

if (!API_KEY) {
  console.error("❌ INFINALL_API_KEY is not set in .env");
  process.exit(1);
}

const client = new OpenAI({
  apiKey: API_KEY,
  baseURL: "https://llm.ganeshnayak.in/v1",
  timeout: 180000,
});

async function main() {
  console.log("--- Step 1: Generating a red apple on a wooden table ---");
  const genResp = await client.images.generate({
    model: "gpt-image-2",
    prompt: "a single red apple on a rustic wooden table, cinematic lighting, photorealistic",
    n: 1,
    size: "1024x1024",
    quality: "low",
  });

  const b64 = genResp.data?.[0]?.b64_json;
  if (!b64) {
    console.error("Failed to generate base image");
    return;
  }
  console.log("✅ Base image generated successfully.");
  const sourceBuffer = Buffer.from(b64, "base64");

  // Ensure source image is RGBA PNG
  const sourcePng = await sharp(sourceBuffer).png().toBuffer();

  // Create OpenAI-compliant mask: RGBA PNG where edit region (center) has alpha=0 (transparent) or alpha channel
  // Let's create an RGBA mask where center (apple area: 256..768) is transparent (alpha = 0) and outside is opaque (alpha = 255)
  // Also create white on black mask for alternate compatibility
  const width = 1024;
  const height = 1024;
  const maskRaw = Buffer.alloc(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inCenter = x >= 256 && x <= 768 && y >= 256 && y <= 768;
      if (inCenter) {
        // Transparent area = edit area in OpenAI standard
        maskRaw[idx] = 0;
        maskRaw[idx + 1] = 0;
        maskRaw[idx + 2] = 0;
        maskRaw[idx + 3] = 0; // Alpha 0 = transparent
      } else {
        maskRaw[idx] = 0;
        maskRaw[idx + 1] = 0;
        maskRaw[idx + 2] = 0;
        maskRaw[idx + 3] = 255; // Alpha 255 = keep
      }
    }
  }

  const maskPng = await sharp(maskRaw, { raw: { width, height, channels: 4 } }).png().toBuffer();

  console.log("\n--- Step 2: Testing client.images.edit() with prompt 'a green apple' ---");
  try {
    const imageFile = await toFile(sourcePng, "source.png", { type: "image/png" });
    const maskFile = await toFile(maskPng, "mask.png", { type: "image/png" });

    const editResp = await client.images.edit({
      model: "gpt-image-2",
      image: imageFile,
      mask: maskFile,
      prompt: "a shiny green apple replacing the red apple",
      n: 1,
      size: "1024x1024",
    });

    const editB64 = editResp.data?.[0]?.b64_json;
    if (editB64) {
      console.log(`✅ images.edit() SUCCEEDED! Response payload size: ${(Buffer.from(editB64, "base64").length / 1024).toFixed(1)} KB`);
    } else {
      console.log(`Response received without b64: ${JSON.stringify(editResp.data?.[0])}`);
    }
  } catch (err) {
    console.error(`❌ images.edit() returned error: ${err.message} (status: ${err.status})`);
  }
}

main();
