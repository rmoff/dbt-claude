#!/usr/bin/env node
// Takes a screenshot of eval-dashboard.html served from a given directory.
// Usage: node verify-screenshot.js <serve-dir> <output-path>
//
// Starts an HTTP server on a random port, loads the dashboard,
// waits for content to render, takes a full-page screenshot, and exits.

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const serveDir = process.argv[2];
const outputPath = process.argv[3] || 'screenshot.png';

if (!serveDir) {
  console.error('Usage: node verify-screenshot.js <serve-dir> [output-path]');
  process.exit(1);
}

// Simple static file server
function createServer(dir) {
  const mimeTypes = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.jsonl': 'text/plain', '.png': 'image/png',
  };
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let filePath = path.join(dir, decodeURIComponent(url.pathname));
    if (filePath.endsWith('/')) filePath += 'index.html';
    const ext = path.extname(filePath);
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'text/plain' });
      res.end(data);
    });
  });
}

(async () => {
  const server = createServer(serveDir);
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });

  await page.goto(`http://localhost:${port}/eval-dashboard.html`, { waitUntil: 'networkidle' });

  // Wait for either compare table or grid panes to appear
  await page.waitForSelector('.compare-table, .pane, .topbar-title', { timeout: 5000 }).catch(() => {});

  // Extra settle time for rendering
  await page.waitForTimeout(500);

  await page.screenshot({ path: outputPath, fullPage: true });
  console.log(outputPath);

  await browser.close();
  server.close();
})();
