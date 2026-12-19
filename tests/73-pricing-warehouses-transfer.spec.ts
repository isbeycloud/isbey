import { test, expect } from './fixtures/adminSession';

const modal = (page: any, name: string | RegExp) => page.locator('.modal-dialog').filter({ has: page.getByRole('heading', { name }) });

test('product form defaults to central warehouse and persists an independent USD price definition', async ({ page, request, adminSession }) => {
  const headers={Authorization:`Bearer ${adminSession.token}`};
  const meta=await (await request.get('/api/products/meta/groups-warehouses',{headers})).json();
  const center=meta.warehouses.find((w:any)=>w.isDefault);expect(center.name).toBe('Merkez Depo');
  await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);
  await page.goto('/');await page.locator('aside').getByRole('button',{name:'Stok',exact:true}).click();
  await page.getByRole('button',{name:'Yeni Stok Kartı Ekle',exact:true}).click();
  const form=modal(page,'Yeni Stok Kartı Oluştur');
  await expect(form.getByLabel('Ana depo')).toHaveValue(center.id);
  await form.getByPlaceholder('Örn: 27 inç IPS Monitör').fill('UI dövizli ürün');
  await form.getByRole('button',{name:'Fiyat tanımı ekle',exact:true}).click();
  await form.getByLabel('Tutar 1',{exact:true}).fill('100');
  await expect(form.getByLabel('Para birimi 1',{exact:true})).toHaveValue('USD');
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/products') && r.request().method()==='POST');
  await form.getByRole('button',{name:'Kaydet',exact:true}).click();
  const response=await saved;expect(response.status()).toBe(200);
  const product=(await response.json()).product;
  expect(product.warehouseId).toBe(center.id);expect(product.priceDefinitions[0]).toMatchObject({amount:100,currency:'USD',kind:'SALE'});
});

test('sales form keeps USD prices and the rate while defaulting an overridable warehouse', async ({ page, request, adminSession }) => {
  const headers={Authorization:`Bearer ${adminSession.token}`};
  const meta=await (await request.get('/api/products/meta/groups-warehouses',{headers})).json();
  const center=meta.warehouses.find((w:any)=>w.isDefault);
  const created=await request.post('/api/products',{headers,data:{name:'Fatura USD test',unit:'Adet',purchasePrice:50,salePrice:0,initialStock:10,vatRate:20,warehouseId:center.id,priceDefinitions:[{id:'e2e-usd',kind:'SALE',amount:100,currency:'USD',validFrom:'2026-01-01'}]}});
  expect(created.ok()).toBeTruthy();const {product}=await created.json();
  const customers=await (await request.get('/api/customers',{headers})).json();const customer={...customers.customers[0],taxNumber:'1681136628'};
  await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);
  await page.route('**/api/products',route=>route.fulfill({json:{success:true,products:[product]}}));
  await page.route('**/api/customers?*',route=>route.fulfill({json:{success:true,customers:[customer]}}));
  await page.route('**/api/exchange-rates/daily?*',route=>route.fulfill({json:{success:true,currency:'USD',rate:39}}));
  await page.route('**/api/v1/taxpayers/check?*',route=>route.fulfill({json:{success:true,taxpayer:{identifier:customer.taxNumber,isEInvoiceUser:false}}}));
  let submitted:any;
  await page.route('**/api/invoices',route=>{
    if(route.request().method()!=='POST')return route.continue();
    submitted=route.request().postDataJSON();return route.fulfill({json:{success:true,invoice:{id:'ui-invoice-saved',invoiceNo:'UI-USD',...submitted},message:'Kaydedildi'}});
  });
  await page.goto('/');await page.locator('aside').getByText('Faturalar',{exact:true}).click();
  await page.getByRole('button',{name:'Yeni Satış Faturası',exact:true}).click();
  const form=modal(page,'Yeni Satış & E-Fatura Oluştur');
  await expect(form.getByLabel('Fatura deposu')).toHaveValue(center.id);
  await form.getByLabel('Fatura para birimi').selectOption('USD');
  await form.getByLabel('Döviz kuru').fill('40');
  await form.getByRole('button',{name:/Cari Seç \(F2\)/}).click();
  const picker=modal(page,'Cari Hesap & Muhatap Seçimi');await picker.getByRole('row').filter({hasText:customer.code}).dblclick();
  await form.getByLabel('Yeni eklenecek ürünlerin fiyat kaynağı').selectOption('DEFINED_SALE');
  await form.getByRole('button',{name:/Ürünler Penceresi/}).click();
  await modal(page,'Ürün & Stok Kartı Seçimi').getByRole('button',{name:'Seç',exact:true}).click();
  await expect(form.getByRole('spinbutton',{name:/Fatura USD test fiyatı/})).toHaveValue('100');
  await expect(form.getByLabel('Fatura para birimi')).toBeDisabled();
  await expect(form.getByText('120,00 USD',{exact:true}).first()).toBeVisible();
  await expect(form.getByText('4.800,00 ₺',{exact:true})).toBeVisible();
  await expect(form.getByRole('status').filter({hasText:'cari kayıt USD kalır'})).toBeVisible();
  await form.getByRole('button',{name:/Faturayı Kaydet ve Muhasebeleştir/}).click();
  await expect.poll(()=>submitted).toBeTruthy();
  expect(submitted).toMatchObject({currency:'USD',exchangeRate:40,warehouseId:center.id});expect(submitted.items[0].unitPrice).toBe(100);
});

test('cash customer transfer records paired USD entries without creating cash movements', async ({ page, request, adminSession }) => {
  const headers={Authorization:`Bearer ${adminSession.token}`};
  const customers=(await (await request.get('/api/customers',{headers})).json()).customers.filter((c:any)=>c.active!==false);
  expect(customers.length).toBeGreaterThan(1);const [source,target]=customers;
  const cashBefore=(await (await request.get('/api/cash',{headers})).json()).cashRegisters;
  await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);
  await page.goto('/');await page.locator('aside').getByRole('button',{name:'Nakit / POS',exact:true}).click();
  await page.getByRole('button',{name:'Kasa Hareketleri',exact:true}).click();
  await page.getByRole('button',{name:'Müşteriler Arası Virman',exact:true}).click();
  await modal(page,'Ödemenin bulunduğu müşteriyi seçin').getByRole('row').filter({hasText:source.code}).dblclick();
  const form=modal(page,'Müşteriler Arası Virman');
  await expect(form.getByLabel('Fiş Türü',{exact:true})).toHaveValue('TRANSFER');await expect(form.getByLabel('Fiş Türü',{exact:true})).toBeDisabled();
  await form.getByLabel('Virman para birimi').selectOption('USD');
  await form.getByLabel('Karşı Cari Hesap',{exact:true}).selectOption(target.id);
  await form.getByLabel('Tutar (USD)',{exact:true}).fill('10');
  const saving=page.waitForResponse(r=>r.url().endsWith('/api/customers/vouchers')&&r.request().method()==='POST');
  await form.getByRole('button',{name:'Fişi Kaydet',exact:true}).click();
  const response=await saving;expect(response.status()).toBe(201);const {transaction}=await response.json();
  const sourceStatement=await (await request.get(`/api/customers/${source.id}/statement`,{headers})).json();
  const targetStatement=await (await request.get(`/api/customers/${target.id}/statement`,{headers})).json();
  const a=sourceStatement.statement.find((r:any)=>r.documentNo===transaction.documentNo),b=targetStatement.statement.find((r:any)=>r.documentNo===transaction.documentNo);
  expect(a).toMatchObject({currency:'USD',debit:10,credit:0});expect(b).toMatchObject({currency:'USD',debit:0,credit:10});
  expect((await (await request.get('/api/cash',{headers})).json()).cashRegisters).toEqual(cashBefore);
});
