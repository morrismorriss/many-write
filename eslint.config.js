import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/", "target/", "src-tauri/gen/", "e2e/out/"] },
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommended, reactHooks.configs.flat.recommended],
    // `({ drop: _drop, ...rest }) => rest` is how this code leaves a field out of a copy.
    rules: { "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }] },
    languageOptions: { globals: globals.browser },
  },
  {
    // Node scripts. The end-to-end tests also run code inside the browser page.
    files: ["**/*.{js,mjs}", "vite.config.ts"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
