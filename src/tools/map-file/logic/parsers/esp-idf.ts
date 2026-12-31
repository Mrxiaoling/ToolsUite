import { gnuLdParser } from "./gnu-ld";
import type { MapDialectParser, ParserContext, RawMapOutput } from "../types";

export const espIdfParser: MapDialectParser = {
  dialect: "esp-idf",
  detect(lines) {
    const text = lines.join("\n").toLowerCase();
    let score = gnuLdParser.detect(lines) * 0.45;
    if (/esp-idf|esp32|xtensa|riscv32/.test(text)) score += 0.3;
    if (/\.iram|\.dram|\.flash\.(text|rodata)|memory configuration/.test(text)) score += 0.25;
    return Math.min(score, 1);
  },
  parse(context: ParserContext): RawMapOutput {
    const result = gnuLdParser.parse(context);
    return {
      ...result,
      diagnostics: result.diagnostics.map((item) => ({ ...item, message: `[ESP-IDF] ${item.message}` }))
    };
  }
};
