import "dotenv/config";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  nodeEnv: process.env["NODE_ENV"] ?? "development",
  port: parseInt(process.env["PORT"] ?? "4000", 10),

  database: {
    url: requireEnv("DATABASE_URL"),
  },

  jwt: {
    accessSecret: requireEnv("JWT_ACCESS_SECRET"),
    refreshSecret: requireEnv("JWT_REFRESH_SECRET"),
    accessExpiresIn: process.env["JWT_ACCESS_EXPIRES_IN"] ?? "15m",
    refreshExpiresIn: process.env["JWT_REFRESH_EXPIRES_IN"] ?? "7d",
  },

  client: {
    url: process.env["CLIENT_URL"] ?? "http://localhost:3000",
  },

  mail: {
    host: requireEnv("SMTP_HOST"),
    port: parseInt(process.env["SMTP_PORT"] ?? "587", 10),
    user: requireEnv("SMTP_USER"),
    pass: requireEnv("SMTP_PASS"),
    from: process.env["SMTP_FROM"] ?? "Kosh <noreply@kosh.app>",
  },

  log: {
    level: process.env["LOG_LEVEL"] ?? "info",
  },

  get isDev() {
    return this.nodeEnv === "development";
  },

  get isProd() {
    return this.nodeEnv === "production";
  },

  get isTest() {
    return this.nodeEnv === "test";
  },
} as const;
