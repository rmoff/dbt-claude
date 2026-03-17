// @ts-check
const { test, expect } = require('@playwright/test');

const BASE_URL = 'http://localhost:8091/eval-dashboard-v2/index.html';

test.describe('Eval Dashboard v2 - New Features', () => {

  test('Show full log button enables all event types', async ({ page }) => {
    // Navigate to a run detail page
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Wait for event toggles to load
    await expect(page.locator('.tog-group')).toBeVisible();

    // First, disable some toggles
    const toolsToggle = page.locator('.tog-tools');
    const resultToggle = page.locator('.tog-result');
    const thinkingToggle = page.locator('.tog-thinking');

    // Make sure at least one is off
    if (await toolsToggle.locator('.on').isVisible().catch(() => true)) {
      await toolsToggle.click();
    }
    if (await resultToggle.locator('.on').isVisible().catch(() => true)) {
      await resultToggle.click();
    }

    // Verify they're off (should not have 'on' class)
    await expect(toolsToggle).not.toHaveClass(/on/);
    await expect(resultToggle).not.toHaveClass(/on/);

    // Click "show full log" button
    const showFullBtn = page.locator('.tog-show-all');
    await expect(showFullBtn).toBeVisible();
    await expect(showFullBtn).toHaveText('show full log');
    await showFullBtn.click();

    // Wait a moment for state to update
    await page.waitForTimeout(100);

    // All toggles should now be on
    await expect(page.locator('.tog-text')).toHaveClass(/on/);
    await expect(page.locator('.tog-user')).toHaveClass(/on/);
    await expect(page.locator('.tog-tools')).toHaveClass(/on/);
    await expect(page.locator('.tog-result')).toHaveClass(/on/);
    await expect(page.locator('.tog-thinking')).toHaveClass(/on/);

    console.log('✓ Show full log button successfully enabled all event types');
  });

  test('Export to AsciiDoc button exists and is clickable', async ({ page }) => {
    // Navigate to a run detail page
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Find the export button
    const exportBtn = page.locator('button.export-btn');
    await expect(exportBtn).toBeVisible();
    await expect(exportBtn).toHaveText('Export to AsciiDoc');

    console.log('✓ Export to AsciiDoc button is visible and has correct text');
  });

  test('Export to AsciiDoc triggers download', async ({ page }) => {
    // Navigate to a run detail page
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Wait for run data to load
    await expect(page.locator('.run-feed .event').first()).toBeVisible({ timeout: 10000 });

    // Set up download listener
    const downloadPromise = page.waitForEvent('download', { timeout: 5000 });

    // Click export button
    const exportBtn = page.locator('button.export-btn');
    await exportBtn.click();

    // Wait for download
    const download = await downloadPromise;

    // Verify download filename
    const filename = download.suggestedFilename();
    expect(filename).toMatch(/\.adoc$/);
    expect(filename).toContain('D-rich-with-skills');

    console.log(`✓ Export triggered download: ${filename}`);

    // Save and read the downloaded file to verify it's AsciiDoc
    const path = await download.path();
    const fs = require('fs');
    const content = fs.readFileSync(path, 'utf-8');

    // Verify AsciiDoc structure
    expect(content).toContain('= D-rich-with-skills');
    expect(content).toContain('== Turn');
    expect(content).toMatch(/:(model|turns|cost):/);

    console.log('✓ Downloaded file contains valid AsciiDoc structure');
    console.log(`   File size: ${content.length} bytes`);
  });

  test('Show full log button styling is correct', async ({ page }) => {
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    const showFullBtn = page.locator('.tog-show-all');
    await expect(showFullBtn).toBeVisible();

    // Check it has the correct classes
    const classes = await showFullBtn.getAttribute('class');
    expect(classes).toContain('tog');
    expect(classes).toContain('tog-show-all');

    console.log('✓ Show full log button has correct styling classes');
  });
});
