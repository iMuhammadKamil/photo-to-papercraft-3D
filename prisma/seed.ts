import { loadEnvConfig } from "@next/env";
import { AiEngineType, PrismaClient } from "@prisma/client";

loadEnvConfig(process.cwd());

const DEFAULT_SETTINGS: Array<{
  key: string;
  valueJson: number | boolean;
  description: string;
}> = [
  {
    key: "guest_demo_generations_per_session",
    valueJson: 1,
    description:
      "Maximum free demo 3D generations permitted per guest session (Master Plan Section 9.2).",
  },
  {
    key: "free_user_generations_per_month",
    valueJson: 5,
    description:
      "Maximum successful 3D model generations per month for registered free users (Section 9.3).",
  },
  {
    key: "free_user_max_saved_projects",
    valueJson: 5,
    description:
      "Maximum saved projects stored simultaneously for registered free users (Sections 9.3 & 10.3).",
  },
  {
    key: "maintenance_mode",
    valueJson: false,
    description:
      "When true, blocks new generation jobs while preserving read access and admin operations (Section 16.7).",
  },
];

const DEFAULT_PROVIDERS: Array<{
  engineType: AiEngineType;
  providerKey: string;
  displayName: string;
  isPrimary: boolean;
  isBackup: boolean;
}> = [
  {
    engineType: AiEngineType.VISION,
    providerKey: "gemini-2.5-flash",
    displayName: "Google Gemini 2.5 Flash (Vision)",
    isPrimary: true,
    isBackup: false,
  },
  {
    engineType: AiEngineType.LEARNING,
    providerKey: "gemini-2.5-flash",
    displayName: "Google Gemini 2.5 Flash (Educational Learning)",
    isPrimary: true,
    isBackup: false,
  },
  {
    engineType: AiEngineType.IMAGE_TO_3D,
    providerKey: "primary-image-to-3d",
    displayName: "Primary Image-to-3D Geometry Engine",
    isPrimary: true,
    isBackup: false,
  },
];

export async function seedDatabase(prisma: PrismaClient): Promise<{
  settingsCount: number;
  providersCount: number;
}> {
  for (const setting of DEFAULT_SETTINGS) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: {},
      create: {
        key: setting.key,
        valueJson: setting.valueJson,
        description: setting.description,
      },
    });
  }

  for (const provider of DEFAULT_PROVIDERS) {
    await prisma.aiProviderConfig.upsert({
      where: {
        engineType_providerKey: {
          engineType: provider.engineType,
          providerKey: provider.providerKey,
        },
      },
      update: {},
      create: {
        engineType: provider.engineType,
        providerKey: provider.providerKey,
        displayName: provider.displayName,
        isPrimary: provider.isPrimary,
        isBackup: provider.isBackup,
        isEnabled: true,
      },
    });
  }

  return {
    settingsCount: DEFAULT_SETTINGS.length,
    providersCount: DEFAULT_PROVIDERS.length,
  };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const result = await seedDatabase(prisma);
    console.log(
      `Seeded ${result.settingsCount} system settings and ${result.providersCount} AI provider records.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("prisma/seed.ts");

if (isDirectExecution) {
  main().catch((err) => {
    console.error("Database seed failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
