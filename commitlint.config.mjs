export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "type-enum": [
      2,
      "always",
      ["feat", "fix", "chore", "docs", "test", "refactor", "perf", "ci", "build", "revert"],
    ],
    "header-max-length": [2, "always", 120],
  },
};
