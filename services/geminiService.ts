
import { GoogleGenAI, Type } from "@google/genai";
import { CacheAnalysis } from "../types";
import { Language } from "../translations";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || process.env.API_KEY });

export async function analyzeWebsite(targets: string, lang: Language, isCloudflare: boolean = false): Promise<CacheAnalysis> {
  const langPrompt = lang === 'zh' ? "请使用中文回答所有字段。" : "Please answer all fields in English.";
  const cfPrompt = isCloudflare 
    ? "The user has specified these sites use Cloudflare. Focus your analysis on Cloudflare-specific features like Tiered Cache and Cache Reserve." 
    : "General CDN analysis.";
  
  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: `Analyze these website(s) or sitemap(s) for a global cache warming strategy: 
    ${targets}

    Task:
    1. Identify critical priority paths across all provided targets.
    2. Provide optimization recommendations for the infrastructure.
    3. Detect likely technology stack.
    4. Provide an overall cache readiness score (0-100).

    ${cfPrompt}
    ${langPrompt}`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          priorityUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
          detectedTech: { type: Type.STRING },
          cacheScore: { type: Type.NUMBER }
        },
        required: ["recommendations", "priorityUrls", "detectedTech", "cacheScore"]
      }
    }
  });

  try {
    return JSON.parse(response.text.trim());
  } catch (e) {
    console.error("Failed to parse AI response", e);
    return {
      recommendations: ["Ensure Cache-Control headers are set"],
      priorityUrls: targets.split(/[\n,]+/).map(t => t.trim()).filter(t => t),
      detectedTech: "Multi-platform / General Web",
      cacheScore: 50
    };
  }
}

/**
 * Discovers URLs from a target. 
 * If isManualDiscovery is false, it only attempts to parse if the target looks like an XML sitemap.
 */
export async function discoverSitemapUrls(targetUrl: string, isManualDiscovery: boolean = false): Promise<string[]> {
  // Normalize URL
  let baseUrl = targetUrl.trim();
  if (!baseUrl.startsWith('http')) baseUrl = `https://${baseUrl}`;

  // Check if it's already a sitemap XML
  const isDirectSitemap = baseUrl.toLowerCase().endsWith('.xml');

  // If it's not a sitemap and we aren't forcing discovery, just return the URL itself
  if (!isDirectSitemap && !isManualDiscovery) {
    return [baseUrl];
  }

  // Attempt 1: Physical Fetch
  try {
    const sitemapUrl = isDirectSitemap ? baseUrl : (baseUrl.endsWith('/') ? `${baseUrl}sitemap.xml` : `${baseUrl}/sitemap.xml`);
    const response = await fetch(sitemapUrl);
    if (response.ok) {
      const text = await response.text();
      // Use regex instead of DOMParser to be compatible with both Browser and Node.js
      const locMatch = text.match(/<loc>(.*?)<\/loc>/g);
      if (locMatch) {
        return locMatch.map(m => m.replace(/<\/?loc>/g, '').trim()).filter(l => l);
      }
    }
  } catch (e) {
    console.warn(`Direct sitemap fetch failed for ${baseUrl}.`);
  }

  // Fallback: AI Reconstruction + Common Pattern Expansion (Only if discovery is intended)
  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: `I am performing a global CDN cache warmup for ${baseUrl}. 
    Direct access to sitemap.xml is restricted or the path is invalid. 
    Task: Exhaustively reconstruct the site structure for this domain. 
    Include:
    1. Core pages (home, about, contact, privacy)
    2. Category pages (products, services, blog, news)
    3. Common deep paths based on the domain's likely purpose.
    Generate a list of exactly 15-20 most critical absolute URLs.`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          urls: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "List of absolute URLs to warm up"
          }
        },
        required: ["urls"]
      }
    }
  });

  try {
    const data = JSON.parse(response.text.trim());
    return data.urls && data.urls.length > 0 ? data.urls : [baseUrl];
  } catch (e) {
    return [baseUrl];
  }
}
