/**
 * Live test script: Testing the updated InfinallProvider.edit() end-to-end.
 * Case: Generate a red apple on a table, mask the apple, edit to "a green apple".
 */
const { InfinallProvider } = require("../packages/ai-provider/dist/index.js");
const dotenv = require("dotenv");
const path = require("path");
const fs = require("fs");
const sharp = require("sharp");

dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function runLiveTest() {
  const apiKey = process.env.INFINALL_API_KEY;
  if (!apiKey) {
    console.error("Missing INFINALL_API_KEY");
    return;
  }

  // Use dynamic import since ai-provider is TypeScript
  const { InfinallProvider } = await import("../packages/ai-provider/src/infinall.ts");

  const provider = new InfinallProvider(apiKey);

  console.log("==================================================");
  console.log("1. Generating base image: Red apple on wooden table");
  console.log("==================================================");

  const genResult = await provider.generate({
    prompt: "a single fresh red apple sitting on a rustic wooden tabletop, warm soft lighting, photography",
    aspectRatio: "1:1",
  });

  console.log(`✅ Base image generated: ${genResult.width}x${genResult.height}, ${genResult.contentType}, ${(genResult.bytes.byteLength / 1024).toFixed(1)} KB`);

  const outDir = path.resolve(__dirname, "test-output");
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, "1_base_red_apple.png"), Buffer.from(genResult.bytes));
  console.log(`Saved: scripts/test-output/1_base_red_apple.png`);

  console.log("\n==================================================");
  console.log("2. Creating circular/center mask over the apple");
  console.log("==================================================");

  // Create center mask (white = edit area, black = keep)
  const maskRaw = Buffer.alloc(1024 * 1024);
  const cx = 512, cy = 512, radius = 220;
  for (let y = 0; y < 1024; y++) {
    for (let x = 0; x < 1024; x++) {
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      maskRaw[y * 1024 + x] = dist <= radius ? 255 : 0;
    }
  }
  const maskPng = await sharp(maskRaw, { raw: { width: 1024, height: 1024, channels: 1 } }).png().toBuffer();
  fs.writeFileSync(path.join(outDir, "2_mask.png"), maskPng);

  console.log("\n==================================================");
  console.log("3. Inpainting via native images.edit(): 'a crisp green granny smith apple'");
  console.log("==================================================");

  const editResult = await provider.edit({
    prompt: "a crisp green granny smith apple with realistic water droplets",
    originalPrompt: "a single fresh red apple sitting on a rustic wooden tabletop, warm soft lighting, photography",
    sourceBytes: genResult.bytes,
    maskBytes: new Uint8Array(maskPng),
    width: 1024,
    height: 1024,
    bbox: { x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2 },
  });

  console.log(`✅ Inpainted result received: ${editResult.width}x${editResult.height}, ${editResult.contentType}, ${(editResult.bytes.byteLength / 1024).toFixed(1)} KB`);

  fs.writeFileSync(path.join(outDir, "3_inpainted_green_apple.png"), Buffer.from(editResult.bytes));
  console.log(`Saved: scripts/test-output/3_inpainted_green_apple.png`);
  console.log("==================================================");
  console.log("LIVE TEST COMPLETED SUCCESSFULLY!");
  console.log("==================================================");
}

runLiveTest().catch(console.error);
