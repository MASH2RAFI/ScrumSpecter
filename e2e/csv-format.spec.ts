import { expect, test } from "@playwright/test";

import { csvCell } from "../src/features/export/format";

// A cell a spreadsheet would run as a formula is kept as text; a plain negative number is left alone.
test("csv cells: formulas are made text, plain negative numbers are not", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("-5 degrees")).toBe("'-5 degrees");
    expect(csvCell("-1+2")).toBe("'-1+2");
    expect(csvCell("-5")).toBe("-5");
    expect(csvCell(-2.5)).toBe("-2.5");
    expect(csvCell("plain")).toBe("plain");
});
