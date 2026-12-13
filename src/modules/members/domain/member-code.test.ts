import { describe, expect, it } from "vitest";
import { generateMemberCode } from "./member-code.js";

describe("generateMemberCode", () => {
  it("uses the first three letters of the first and last name", () => {
    expect(generateMemberCode("Sabin Shrestha", 1)).toBe("SAB-SHR-001");
    expect(generateMemberCode("Ram Bahadur", 2)).toBe("RAM-BAH-002");
    expect(generateMemberCode("Sita Sharma", 3)).toBe("SIT-SHA-003");
  });

  it("ignores middle names and extra spaces", () => {
    expect(generateMemberCode("  Ram Bahadur Thapa  ", 12)).toBe("RAM-THA-012");
  });

  it("repeats a single name on both sides", () => {
    expect(generateMemberCode("Ram", 4)).toBe("RAM-RAM-004");
  });

  it("keeps sequences past 999 unpadded", () => {
    expect(generateMemberCode("Gita Karki", 1000)).toBe("GIT-KAR-1000");
  });
});
