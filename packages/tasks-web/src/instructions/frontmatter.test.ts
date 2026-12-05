import { describe, expect, it } from "vite-plus/test";

import {
  formatByteSize,
  frontmatterInner,
  joinFrontmatter,
  splitFrontmatter,
  wrapFrontmatter,
} from "./frontmatter.ts";

describe("instruction frontmatter helpers", () => {
  it("preserves YAML frontmatter cleanly across split and join", () => {
    const input = "---\nname: test-skill\ndescription: Does things\n---\n\n# Heading\nBody text\n";
    const split = splitFrontmatter(input);
    expect(split.frontmatter).toBe("---\nname: test-skill\ndescription: Does things\n---\n");
    expect(split.body).toBe("\n# Heading\nBody text\n");
    expect(joinFrontmatter(split.frontmatter, split.body)).toBe(input);
    expect(frontmatterInner(split.frontmatter!)).toBe("name: test-skill\ndescription: Does things");
  });

  it("leaves markdown without leading frontmatter untouched", () => {
    const input = "# CLAUDE.md\n\n---\n\nHorizontal rule is not frontmatter.\n";
    const split = splitFrontmatter(input);
    expect(split.frontmatter).toBeNull();
    expect(split.body).toBe(input);
    expect(joinFrontmatter(split.frontmatter, split.body)).toBe(input);
  });

  it("wraps edited frontmatter and drops empty frontmatter", () => {
    expect(wrapFrontmatter("name: demo\nglobs: '*.ts'\n")).toBe(
      "---\nname: demo\nglobs: '*.ts'\n---\n",
    );
    expect(wrapFrontmatter("   \n  ")).toBeNull();
  });

  it("formats byte sizes cleanly", () => {
    expect(formatByteSize(null)).toBe("");
    expect(formatByteSize(42)).toBe("42 B");
    expect(formatByteSize(2048)).toBe("2.0 KB");
    expect(formatByteSize(18_415)).toBe("18 KB");
  });
});
