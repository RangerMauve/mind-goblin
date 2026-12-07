import htmlParser from "@html-eslint/parser";
import htmlPlugin from "@html-eslint/eslint-plugin";
import js from "@eslint/js";
import globals from "globals";
import jsInHtml from "eslint-plugin-html";
import tseslint from "typescript-eslint";
import { defineConfig } from "eslint/config";
import eslintPluginPrettierRecommended from "eslint-plugin-prettier/recommended";

export default defineConfig([
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts}"],
    plugins: { js },
    extends: ["js/recommended"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  tseslint.configs.recommended,
  eslintPluginPrettierRecommended,
  {
    files: ["**/*.html"],
    ignores: ["test/fixtures/**"],
    plugins: {
      html: htmlPlugin,
      jsInHtml,
      js,
    },
    languageOptions: {
      parser: htmlParser,
      globals: { ...globals.browser },
    },
    extends: ["js/recommended", "html/recommended"],
    rules: {
      // prettier handles formatting separately; disable its eslint rule for HTML
      // to avoid circular fixes with the JS extraction indentation.
      "prettier/prettier": "off",
      // fragments don't have doctype/html/head/body — disable rules that require them
      "html/require-doctype": "off",
      "html/head-order": "off",
      "html/no-duplicate-in-head": "off",
      // disable conflicting html-eslint style rules
      "html/require-closing-tags": "off",
      "html/no-extra-spacing-tags": "off",
      "html/attrs-newline": "off",
      "html/indent": "off",
    },
  },
  {
    rules: {
      "sort-imports": [
        "error",
        {
          ignoreCase: true,
          ignoreDeclarationSort: true,
          ignoreMemberSort: false,
          memberSyntaxSortOrder: ["none", "all", "multiple", "single"],
          allowSeparatedGroups: true,
        },
      ],
    },
  },
]);
