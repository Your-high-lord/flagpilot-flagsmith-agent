import test from "node:test";
import assert from "node:assert/strict";
import {isRetryableGeminiStatus} from "../src/ai/gemini.js";
test("recognises retryable Gemini rate-limit and transient server responses",()=>{
 for(const status of [408,425,429,500,502,503,504])assert.equal(isRetryableGeminiStatus(status),true,`status ${status}`);
});
test("does not retry permanent Gemini client errors",()=>{
 for(const status of [400,401,403,404,413])assert.equal(isRetryableGeminiStatus(status),false,`status ${status}`);
});
