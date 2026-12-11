// @ts-check
const { test, expect } = require('@playwright/test');

// Grid paste regressions: single-line paste must insert at the caret or
// replace only the selection; block paste must not silently overwrite
// non-empty cells.

async function boot(page) {
  await page.goto('/');
  await expect(page.locator('#settings-toggle')).toBeVisible();
  await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toBeVisible();
}

async function setCell(page, row, col, text, start, end = start) {
  await page.evaluate(({ row, col, text, start, end }) => {
    const cell = document.querySelector(`.data-cell[data-row="${row}"][data-col="${col}"]`);
    cell.focus();
    cell.textContent = text;
    const node = cell.firstChild || cell.appendChild(document.createTextNode(''));
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }, { row, col, text, start, end });
}

async function pasteInto(page, row, col, text) {
  await page.evaluate(({ row, col, text }) => {
    const cell = document.querySelector(`.data-cell[data-row="${row}"][data-col="${col}"]`);
    cell.focus();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: () => text },
    });
    cell.dispatchEvent(event);
  }, { row, col, text });
}

test.describe('Grid paste behavior', () => {
  test('single-line paste appends at the caret instead of deleting prior text', async ({ page }) => {
    await boot(page);
    await setCell(page, 1, 'A', 'Star', 4);
    await pasteInto(page, 1, 'A', 'Moon');
    await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toHaveText('StarMoon');
  });

  test('single-line paste inserts in the middle', async ({ page }) => {
    await boot(page);
    await setCell(page, 1, 'A', 'StarMoon', 4);
    await pasteInto(page, 1, 'A', ' ');
    await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toHaveText('Star Moon');
  });

  test('single-line paste replaces only the selected text', async ({ page }) => {
    await boot(page);
    await setCell(page, 1, 'A', 'StarMoon', 4, 8);
    await pasteInto(page, 1, 'A', 'Sun');
    await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toHaveText('StarSun');
  });

  test('block paste fills empty cells', async ({ page }) => {
    await boot(page);
    await setCell(page, 1, 'A', '', 0);
    await setCell(page, 1, 'B', '', 0);
    await setCell(page, 2, 'A', '', 0);
    await setCell(page, 2, 'B', '', 0);
    await pasteInto(page, 1, 'A', 'alpha\tfirst\nbeta\tsecond');
    await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toHaveText('alpha');
    await expect(page.locator('.data-cell[data-row="1"][data-col="B"]')).toHaveText('first');
    await expect(page.locator('.data-cell[data-row="2"][data-col="A"]')).toHaveText('beta');
    await expect(page.locator('.data-cell[data-row="2"][data-col="B"]')).toHaveText('second');
  });

  test('block paste over non-empty cells requires confirmation', async ({ page }) => {
    await boot(page);
    await setCell(page, 1, 'A', 'old term', 0);
    await setCell(page, 1, 'B', 'old definition', 0);

    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('replace existing cell text');
      await dialog.dismiss();
    });
    await pasteInto(page, 1, 'A', 'new term\tnew definition');
    await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toHaveText('old term');
    await expect(page.locator('.data-cell[data-row="1"][data-col="B"]')).toHaveText('old definition');

    page.once('dialog', async (dialog) => {
      await dialog.accept();
    });
    await pasteInto(page, 1, 'A', 'new term\tnew definition');
    await expect(page.locator('.data-cell[data-row="1"][data-col="A"]')).toHaveText('new term');
    await expect(page.locator('.data-cell[data-row="1"][data-col="B"]')).toHaveText('new definition');
  });
});
