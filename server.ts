import express from "express";
import cors from "cors";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
// import { setGlobalDispatcher, ProxyAgent } from 'undici';

dotenv.config();

import { runEdgeRequest } from "./services/perfopsService";
import { discoverSitemapUrls } from "./services/geminiService";
import { GLOBAL_REGIONS } from "./constants";

// const proxyAgent = new ProxyAgent('http://127.0.0.1:7897');
// setGlobalDispatcher(proxyAgent);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(cors());
  app.use(express.json());

  // API Endpoint for Warmup
  app.post("/api/warmup", async (req, res) => {
    const { 
      url, 
      nodes = GLOBAL_REGIONS, 
      delay = 500, 
      safeMode = true, 
      token = process.env.GLOBALPING_TOKEN, 
      isCloudflare = false,
      discover = false 
    } = req.body;

    if (!url) {
      return res.status(400).json({ error: "Target URL(s) required (string or array)" });
    }

    if (!token) {
      return res.status(400).json({ error: "GlobalPing API Token is required. Please provide it in the request body or set the GLOBALPING_TOKEN environment variable." });
    }
    console.log('req.body===>',req.body)
    try {
      // 1. URL Normalization & Discovery
      const rawInputs = Array.isArray(url) ? url : url.split(/[\n,]+/).map((u: string) => u.trim()).filter((u: string) => u);
      let urlsToWarm: string[] = [];

      if (discover) {
        for (const u of rawInputs) {
          try {
            const discovered = await discoverSitemapUrls(u, true);
            urlsToWarm = [...urlsToWarm, ...discovered];
          } catch (e) {
            urlsToWarm.push(u.startsWith('http') ? u : `https://${u}`);
          }
        }
        urlsToWarm = Array.from(new Set(urlsToWarm)); // De-duplicate
      } else {
        urlsToWarm = rawInputs.map((u: string) => u.startsWith('http') ? u : `https://${u}`);
      }

      const results: any[] = [];
      let currentNodes = [...nodes];
      const totalExpectedRequests = urlsToWarm.length * currentNodes.length;
      
      console.log(`>>> [API] Initializing Warmup for ${urlsToWarm.length} paths across ${currentNodes.length} cities.`);
      if (safeMode) {
        console.log(`>>> [API] Safe Mode Active (Delay: ${delay}ms)`);
      }

      // 2. Execution Loop (Matching UI Batching Logic)
      const batchSize = safeMode ? 3 : 5;
      let stopExecution = false;

      for (let i = 0; i < urlsToWarm.length; i++) {
        if (stopExecution) break;
        const target = urlsToWarm[i];
        const nodesToExclude: string[] = [];

        let j = 0;
        while (j < currentNodes.length) {
          if (stopExecution) break;
          const batch = currentNodes.slice(j, j + batchSize);
          let batchHasError = false;

          for (const node of batch) {
            const apiResult = await runEdgeRequest(target, node.name, node.country, token);
            
            if (apiResult.isNodeMissing) {
              nodesToExclude.push(node.id);
            }
            if (apiResult.error && !apiResult.isNodeMissing) {
              batchHasError = true;
              if (apiResult.error.toLowerCase().includes('too_many_probes')) {
                stopExecution = true;
                break;
              }
            }

            results.push({
              url: target,
              node: node.name,
              iata: node.iata,
              status: apiResult.error ? 'error' : 'success',
              latency: apiResult.latency,
              error: apiResult.error
            });

            const finalDelay = safeMode ? delay : 200;
            await new Promise(r => setTimeout(r, finalDelay));
          }

          if (batchHasError) {
            // In API context, we don't wait 1 hour, but we do a small backoff or stop
            console.log(`>>> [API] Error detected in batch. Applying 5s backoff.`);
            // await new Promise(r => setTimeout(r, 100));
            j += batchSize; // Continue to next batch after backoff
          } else {
            j += batchSize;
            await new Promise(r => setTimeout(r, safeMode ? delay * 2 : 100));
          }
        }

        if (nodesToExclude.length > 0) {
          currentNodes = currentNodes.filter(n => !nodesToExclude.includes(n.id));
        }
      }

      res.json({
        success: true,
        message: stopExecution 
        ? "Operation aborted due to GlobalPing rate limits (too_many_probes)." 
        : "Batch warmup operation completed successfully.",
        summary: {
          totalPaths: urlsToWarm.length,
          totalNodes: nodes.length,
          totalRequestsPlanned: totalExpectedRequests,
          requestsExecuted: results.length,
          successCount: results.filter(r => r.status === 'success').length,
          errorCount: results.filter(r => r.status === 'error').length,
          avgLatency: Math.round(results.reduce((acc, r) => acc + (r.latency || 0), 0) / (results.length || 1))
        },
        results: results.slice(0, 100) // Return first 100 results for verification
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message || "Internal Server Error" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
