import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";

import { react } from "@truckbuck/config-eslint/react";

export default defineConfig(
  // Prebuilt Vercel output from scripts/deploy-ops-console.sh.
  globalIgnores([".vercel/**"]),
  react,
  {
    languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } },
  },
  {
    files: ["**/*.tsx"],
    rules: {
      // Context modules export their Provider and hook together by convention.
      "react-refresh/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
          allowExportNames: [
            "useAuth",
            "useAccount",
            "useActiveMembership",
            "useConsoleApi",
            "useHotkeys",
          ],
        },
      ],
    },
  },
  {
    files: ["*.config.ts", "e2e/**"],
    languageOptions: { globals: { ...globals.node } },
  },
);
