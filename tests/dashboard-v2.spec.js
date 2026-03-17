// @ts-check
const { test, expect } = require('@playwright/test');

const BASE_URL = 'http://localhost:8091/eval-dashboard-v2/index.html';

test.describe('Eval Dashboard v2', () => {

  test('1. Compare table loads with grouped runs', async ({ page }) => {
    await page.goto(BASE_URL);
    // Wait for compare table to render
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });
    // Should have rows in the table
    const rows = page.locator('.compare-table tbody tr');
    await expect(rows.first()).toBeVisible();
    const rowCount = await rows.count();
    expect(rowCount).toBeGreaterThan(0);
    console.log(`Compare table has ${rowCount} rows`);
  });

  test('2. Column headers sort on click', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Click "Total /27" header
    const totalHeader = page.locator('.compare-table th', { hasText: 'Total /27' });
    await totalHeader.click();
    // Should have sorted-asc class
    await expect(totalHeader).toHaveClass(/sorted-asc/);

    // Click again for desc
    await totalHeader.click();
    await expect(totalHeader).toHaveClass(/sorted-desc/);
  });

  test('3. Filter pills toggle correctly', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Find a filter pill
    const pills = page.locator('.filter-pill');
    const pillCount = await pills.count();
    expect(pillCount).toBeGreaterThan(0);

    // Click first pill - should toggle filtering
    const firstPill = pills.first();
    await firstPill.click();
    // Table should re-render (still be visible)
    await expect(page.locator('.compare-table')).toBeVisible();
  });

  test('4. Click row expands group and sub-row navigates to run detail', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Click the expand cell [+] to expand a group
    const expandCell = page.locator('.compare-table .expand-cell').first();
    await expect(expandCell).toBeVisible();
    await expandCell.click();

    // Sub-rows should appear
    await expect(page.locator('.compare-table .sub-row').first()).toBeVisible({ timeout: 5000 });

    // Click a dimension cell in the sub-row (judge/eval cells have stopPropagation)
    await page.locator('.compare-table .sub-row').first().locator('td.dim-val').first().click();
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });
  });

  test('5. Run detail loads with sidebar and event stream', async ({ page }) => {
    // Navigate directly to a known run
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');

    // Wait for run detail to load
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Sidebar should be visible
    await expect(page.locator('.run-sidebar')).toBeVisible();

    // Event stream should have events
    const events = page.locator('.run-feed .event, .run-feed .event-sys');
    await expect(events.first()).toBeVisible({ timeout: 10000 });
    const eventCount = await events.count();
    expect(eventCount).toBeGreaterThan(0);
    console.log(`Run detail shows ${eventCount} events`);

    // Turn list in sidebar
    const turnItems = page.locator('.turn-item');
    await expect(turnItems.first()).toBeVisible();
    console.log(`Sidebar has ${await turnItems.count()} turns`);
  });

  test('6. Back button returns to compare table', async ({ page }) => {
    // Navigate directly to a run
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Click the topbar back button (not the run-header one)
    const backBtn = page.getByRole('button', { name: '← Back', exact: true });
    await backBtn.click();

    // Should be back at compare table
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 5000 });
  });

  test('7. Browser refresh preserves view state', async ({ page }) => {
    // Navigate to a specific run
    const runUrl = BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1';
    await page.goto(runUrl);
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Refresh the page
    await page.reload();
    // Should still be on the run detail view
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });
  });

  test('8. Judge score cells open detail modal', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Find a judge score cell that's not "-"
    const judgeCells = page.locator('.compare-table td').filter({ hasText: /\/27/ });
    if (await judgeCells.count() > 0) {
      await judgeCells.first().click();
      // Modal should appear
      await expect(page.locator('.modal-overlay')).toBeVisible({ timeout: 3000 });
      await expect(page.locator('.judge-detail')).toBeVisible();

      // Close with ESC
      await page.keyboard.press('Escape');
      await expect(page.locator('.modal-overlay')).not.toBeVisible({ timeout: 2000 });
    }
  });

  test('9. Eval cells open detail modal', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Find a Pass cell with a value > 0
    // The Pass column cells contain just numbers
    const passCells = page.locator('.compare-table td').filter({ hasText: /^\d+$/ });
    if (await passCells.count() > 0) {
      // Click the first non-zero pass cell (we look for green-colored ones)
      const greenCells = page.locator('.compare-table td[style*="green"]');
      if (await greenCells.count() > 0) {
        await greenCells.first().click();
        await page.waitForTimeout(500);
        // Should open eval modal or multi-eval modal
        const modal = page.locator('.modal-overlay');
        if (await modal.isVisible()) {
          await expect(page.locator('.judge-detail')).toBeVisible();
          await page.keyboard.press('Escape');
        }
      }
    }
  });

  test('10. Checkbox selection shows compare action bar', async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Dismiss any open modals
    const modal = page.locator('.modal-overlay');
    if (await modal.isVisible().catch(() => false)) {
      await page.keyboard.press('Escape');
      await expect(modal).not.toBeVisible({ timeout: 2000 });
    }

    // Check two checkboxes (group-level rows have checkboxes)
    const checkboxes = page.locator('.run-check');
    const cbCount = await checkboxes.count();
    expect(cbCount).toBeGreaterThanOrEqual(2);
    await checkboxes.nth(0).click();
    await checkboxes.nth(1).click();

    // Compare action bar should appear
    await expect(page.locator('.compare-action')).toBeVisible({ timeout: 2000 });
    await expect(page.locator('.compare-action-btn')).toHaveText('Compare Logs');
  });

  test('11. Sidebar turn click scrolls event stream', async ({ page }) => {
    await page.goto(BASE_URL + '#/run/D-rich-with-skills%2Fclaude-opus-4-6%2Frun-1');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Wait for events to load
    await expect(page.locator('.run-feed .event').first()).toBeVisible({ timeout: 10000 });

    // Click a turn item near the bottom
    const turnItems = page.locator('.turn-item');
    const turnCount = await turnItems.count();
    if (turnCount > 5) {
      const targetTurn = turnItems.nth(Math.min(turnCount - 1, 10));
      await targetTurn.click();
      // Should have scrolled the feed
      await page.waitForTimeout(500);
    }
  });

  test('12. Contaminated runs are hidden by default', async ({ page }) => {
    // Clear localStorage to ensure fresh state
    await page.goto(BASE_URL);
    await page.evaluate(() => localStorage.removeItem('eval-dash-v2'));
    await page.reload();
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // The contaminated toggle button should be visible
    const toggle = page.locator('.contam-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveText('CONTAMINATED: HIDDEN');

    // Contaminated run rows should NOT be visible when hidden
    const contamRows = page.locator('.compare-table tbody tr.contaminated-row');
    await expect(contamRows).toHaveCount(0);
  });

  test('13. Contaminated toggle shows contaminated runs', async ({ page }) => {
    await page.goto(BASE_URL);
    await page.evaluate(() => localStorage.removeItem('eval-dash-v2'));
    await page.reload();
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Click the toggle to show contaminated runs
    const toggle = page.locator('.contam-toggle');
    await toggle.click();

    // Toggle should now say SHOWN and be active
    await expect(toggle).toHaveText('CONTAMINATED: SHOWN');
    await expect(toggle).toHaveClass(/active/);

    // Contaminated rows should now appear in the table
    const contamRows = page.locator('.compare-table tbody tr.contaminated-row');
    await expect(contamRows.first()).toBeVisible({ timeout: 5000 });
    const count = await contamRows.count();
    expect(count).toBeGreaterThan(0);
    console.log(`Found ${count} contaminated rows when shown`);
  });

  test('14. Contaminated toggle hides runs again', async ({ page }) => {
    await page.goto(BASE_URL);
    await page.evaluate(() => localStorage.removeItem('eval-dash-v2'));
    await page.reload();
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Show contaminated
    const toggle = page.locator('.contam-toggle');
    await toggle.click();
    await expect(page.locator('.compare-table tbody tr.contaminated-row').first()).toBeVisible({ timeout: 5000 });

    // Hide again
    await toggle.click();
    await expect(toggle).toHaveText('CONTAMINATED: HIDDEN');

    // Contaminated rows should be gone
    const contamRows = page.locator('.compare-table tbody tr.contaminated-row');
    await expect(contamRows).toHaveCount(0);
  });

  test('15. Contaminated run detail shows badge', async ({ page }) => {
    await page.goto(BASE_URL);
    await page.evaluate(() => localStorage.removeItem('eval-dash-v2'));
    await page.reload();
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Navigate directly to a contaminated run
    await page.goto(BASE_URL + '#/run/B-rich-with-skills%2Fclaude-opus-4-6');
    await expect(page.locator('.run-layout')).toBeVisible({ timeout: 15000 });

    // Should have a contaminated badge in the header
    const badge = page.locator('.contaminated-badge');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('CONTAMINATED');
  });

  test('16. Contaminated toggle state persists across reload', async ({ page }) => {
    await page.goto(BASE_URL);
    await page.evaluate(() => localStorage.removeItem('eval-dash-v2'));
    await page.reload();
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Show contaminated
    const toggle = page.locator('.contam-toggle');
    await toggle.click();
    await expect(toggle).toHaveText('CONTAMINATED: SHOWN');
    await expect(page.locator('.compare-table tbody tr.contaminated-row').first()).toBeVisible({ timeout: 5000 });

    // Reload
    await page.reload();
    await expect(page.locator('.compare-table')).toBeVisible({ timeout: 10000 });

    // Should still show contaminated runs
    const toggleAfter = page.locator('.contam-toggle');
    await expect(toggleAfter).toHaveText('CONTAMINATED: SHOWN');
    await expect(page.locator('.compare-table tbody tr.contaminated-row').first()).toBeVisible({ timeout: 5000 });
  });
});
