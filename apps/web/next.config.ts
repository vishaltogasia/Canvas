import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const nextConfig = {
	devIndicators: false,
	distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
};

export default nextConfig;