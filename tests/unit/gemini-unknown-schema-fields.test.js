/**
 * Regression test untuk #4283
 *
 * Gemini Antigravity menolak tool schema yang mengandung keyword JSON Schema
 * yang tidak dikenal dengan: "Unknown name X: Cannot find field."
 *
 * Daftar UNSUPPORTED_SCHEMA_CONSTRAINTS di gemini.js belum mencakup
 * "errorMessage" (dan keyword anotasi non-standar serupa yang dipakai sebagian
 * skema tool MCP), menyebabkan error 400 INVALID_ARGUMENT pada tool yang punya
 * field dokumentasi error.
 *
 * Fix: tambah errorMessage, errorMessages, markdownDescription, dan keyword
 * anotasi non-standar lain ke daftar strip.
 */

import { describe, it, expect } from "vitest";
import { cleanJSONSchemaForAntigravity, UNSUPPORTED_SCHEMA_CONSTRAINTS } from "../../open-sse/translator/formats/gemini.js";
import { openaiToGeminiCLIRequest } from "../../open-sse/translator/request/openai-to-gemini.js";

describe("UNSUPPORTED_SCHEMA_CONSTRAINTS mencakup keyword anotasi non-standar (#4283)", () => {
  it("mencakup optional", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("optional");
  });
  it("mencakup ~optional", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("~optional");
  });
  it("mencakup errorMessage", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("errorMessage");
  });
  it("mencakup errorMessages", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("errorMessages");
  });
  it("mencakup markdownDescription", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("markdownDescription");
  });
  it("mencakup minProperties", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("minProperties");
  });
  it("mencakup maxProperties", () => {
    expect(UNSUPPORTED_SCHEMA_CONSTRAINTS).toContain("maxProperties");
  });
});

describe("cleanJSONSchemaForAntigravity membuang errorMessage secara rekursif (#4283)", () => {
  it("mempertahankan keyword skema sebagai nama parameter tanpa membocorkan field skema yang tak dikenal", () => {
    const schema = {
      type: "object",
      unknownKeyword: true,
      properties: {
        type: { type: "string" },
        required: { type: "string" },
        items: { type: "integer" },
        properties: { type: "boolean" },
        "x-option": { type: "string" },
      },
      required: ["type", "required", "items", "properties", "x-option", "missing", "items"],
    };
    expect(cleanJSONSchemaForAntigravity(structuredClone(schema))).toEqual({
      type: "object",
      properties: schema.properties,
      required: ["type", "required", "items", "properties", "x-option"],
    });
  });

  it("menormalisasi cabang nested dan membuang nilai required yang cacat", () => {
    const schema = {
      type: "array",
      items: { anyOf: [
        { type: "null" },
        { allOf: [
          { properties: { first: { description: "Inferred scalar" } }, required: ["first", "missing"] },
          { properties: { second: { type: "string", required: ["invalid"] } } },
        ] },
      ] },
      required: "invalid",
    };
    expect(cleanJSONSchemaForAntigravity(schema)).toEqual({
      type: "array",
      items: {
        type: "object",
        properties: { first: { type: "string", description: "Inferred scalar" }, second: { type: "string" } },
        required: ["first"],
      },
    });
  });

  it("membuang required non-array pada object", () => {
    const schema = { type: "object", properties: { value: { type: "number" } }, required: "value" };
    expect(cleanJSONSchemaForAntigravity(schema)).toEqual({ type: "object", properties: { value: { type: "number" } } });
  });

  it("menghasilkan deklarasi Gemini yang valid untuk parameter tool MCP nested", () => {
    const request = openaiToGeminiCLIRequest("gemini-4-hydrogen", {
      messages: [{ role: "user", content: "Choose a value" }],
      tools: [{
        type: "function",
        function: {
          name: "ask_user",
          parameters: {
            type: "object",
            properties: {
              requestedSchema: {
                type: "object",
                properties: { required: { type: "array", items: { type: "string", unknownKeyword: true } } },
                required: ["required", "missing"],
              },
            },
          },
        },
      }],
    }, true);
    const [tool] = request.tools[0].functionDeclarations;
    expect(tool.parameters.properties.requestedSchema).toEqual({
      type: "object",
      properties: { required: { type: "array", items: { type: "string" } } },
      required: ["required"],
    });
  });

  it("membuang errorMessage di level teratas", () => {
    const schema = {
      type: "object",
      properties: {
        code: { type: "integer" }
      },
      errorMessage: "Invalid input"
    };
    const result = cleanJSONSchemaForAntigravity(structuredClone(schema));
    expect(result).not.toHaveProperty("errorMessage");
  });

  it("membuang errorMessage di dalam array items", () => {
    const schema = {
      type: "object",
      properties: {
        tags: {
          type: "array",
          items: {
            type: "string",
            errorMessage: "Must be a non-empty string"
          }
        }
      }
    };
    const result = cleanJSONSchemaForAntigravity(structuredClone(schema));
    expect(result.properties.tags.items).not.toHaveProperty("errorMessage");
  });

  it("membuang markdownDescription dari property nested", () => {
    const schema = {
      type: "object",
      properties: {
        name: {
          type: "string",
          markdownDescription: "The **name** of the resource"
        }
      }
    };
    const result = cleanJSONSchemaForAntigravity(structuredClone(schema));
    expect(result.properties.name).not.toHaveProperty("markdownDescription");
  });

  it("membuang minProperties / maxProperties", () => {
    const schema = {
      type: "object",
      minProperties: 1,
      maxProperties: 10,
      properties: { x: { type: "string" } }
    };
    const result = cleanJSONSchemaForAntigravity(structuredClone(schema));
    expect(result).not.toHaveProperty("minProperties");
    expect(result).not.toHaveProperty("maxProperties");
  });

  it("membuang ~optional dari root, property nested, dan array items nested", () => {
    const schema = {
      type: "object",
      "~optional": true,
      required: ["name"],
      properties: {
        name: {
          type: "string",
          description: "Entity name"
        },
        metadata: {
          type: "object",
          "~optional": true,
          properties: {
            tags: {
              type: "array",
              "~optional": true,
              items: {
                type: "object",
                "~optional": true,
                properties: {
                  key: { type: "string", "~optional": false },
                  value: { type: "string", "~optional": true }
                }
              }
            }
          }
        }
      }
    };
    const result = cleanJSONSchemaForAntigravity(structuredClone(schema));
    expect(result).not.toHaveProperty("~optional");
    expect(result.required).toEqual(["name"]);
    expect(result.properties.name.type).toBe("string");
    expect(result.properties.name.description).toBe("Entity name");
    expect(result.properties.metadata).not.toHaveProperty("~optional");
    expect(result.properties.metadata.properties.tags).not.toHaveProperty("~optional");
    expect(result.properties.metadata.properties.tags.items).not.toHaveProperty("~optional");
    expect(result.properties.metadata.properties.tags.items.properties.key).not.toHaveProperty("~optional");
    expect(result.properties.metadata.properties.tags.items.properties.key.type).toBe("string");
    expect(result.properties.metadata.properties.tags.items.properties.value).not.toHaveProperty("~optional");
    expect(result.properties.metadata.properties.tags.items.properties.value.type).toBe("string");
  });

  it("membiarkan field valid lainnya utuh", () => {
    const schema = {
      type: "object",
      description: "A valid tool",
      properties: {
        n: { type: "number", description: "A number" }
      }
    };
    const result = cleanJSONSchemaForAntigravity(structuredClone(schema));
    expect(result.description).toBe("A valid tool");
    expect(result.properties.n.description).toBe("A number");
  });
});
