import { test, expect } from './fixtures/adminSession';

test('each tab returns to its own screen on reload', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  const firstMenu = page.getByRole('navigation', { name: 'Üst menü' });
  const stock = firstMenu.getByRole('button', { name: 'Stok', exact: true });
  await stock.click();
  await expect(stock).toHaveAttribute('aria-current', 'page');
  const second = await page.context().newPage();
  await second.goto('/');
  const customers = second.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Cari', exact: true });
  await customers.click();
  await expect(customers).toHaveAttribute('aria-current', 'page');

  await page.reload();
  await expect(stock).toHaveAttribute('aria-current', 'page');
  await second.reload();
  await expect(customers).toHaveAttribute('aria-current', 'page');
});

test('reload restores a Hızlı Bilişim section if browser storage cannot save the last screen', async ({ page, adminSession }) => {
  await page.addInitScript(token => {
    localStorage.setItem('isbey_token', token);
    const store = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('isbey.workspace.') && key.endsWith('.location')) throw new DOMException('Disabled storage', 'QuotaExceededError');
      return store.call(this, key, value);
    };
  }, adminSession.token);
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Üst menü' });
  await menu.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  const links = page.getByRole('navigation', { name: 'Hızlı Bilişim belge ve ayar menüsü' });
  const incoming = links.getByRole('button', { name: 'Gelen e-Faturalar', exact: true });
  await incoming.click();
  await expect(incoming).toHaveAttribute('aria-current', 'page');
  await page.reload();
  await expect(incoming).toHaveAttribute('aria-current', 'page');
});
