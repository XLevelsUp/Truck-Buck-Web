import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";

import { react } from "@truckbuck/config-eslint/react";

export default defineConfig(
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
        { allowConstantExport: true, allowExportNames: ["usePortalApi"] },
      ],
    },
  },
  {
    files: ["public/sw.js"],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
  {
    files: ["*.config.ts"],
    languageOptions: { globals: { ...globals.node } },
  },
);
