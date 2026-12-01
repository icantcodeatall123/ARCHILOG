import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "target",
      "src-tauri",
      "crates",
      "node_modules",
      ".claude",
      "src/ipc/bindings.ts",
      // Bklit UI chart source, vendored from its shadcn registry (upstream style, not ours).
      "src/components/charts",
      "scripts/make-icon.mjs",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx,js,mjs}"],
    languageOptions: {
      ecmaVersion: 2023,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/#[0-9a-fA-F]{3,8}\\b/]",
          message: "No raw hex colors in components. Use a token from src/styles/tokens.css.",
        },
      ],
    },
  },
  {
    files: ["src/test/**", "src/**/*.test.{ts,tsx}", "src/mocks/**", "scripts/**", "vite.config.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
);
