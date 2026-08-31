const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 5173);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const DEFAULT_CONFIG = {
  dataSource: 'free',
  llm: {
    baseUrl: '',
    apiKey: '',
    model: '',
  },
  search: {
    provider: 'eastmoney',
    apiKey: '',
  },
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readConfig() {
  ensureDataDir();
  const envConfig = {
    llm: {
      baseUrl: process.env.LLM_BASE_URL || '',
      apiKey: process.env.LLM_API_KEY || '',
      model: process.env.LLM_MODEL || '',
    },
    search: {
      provider: process.env.SEARCH_PROVIDER || 'eastmoney',
      apiKey: process.env.SEARCH_API_KEY || '',
    },
  };
  if (!fs.existsSync(CONFIG_PATH)) {
    return envConfig;
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return {
      ...JSON.parse(JSON.stringify(DEFAULT_CONFIG)),
      ...JSON.parse(raw),
      ...envConfig,
    };
  } catch {
    return envConfig;
  }
}

function writeConfig(config) {
  ensureDataDir();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
}

function maskSecret(value) {
  if (!value) return '';
  if (value.length <= 4) return '****';
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function parseJsonp(text, startToken) {
  const start = text.indexOf(startToken);
  if (start === -1) return null;
  const bracket = text.indexOf('(', start);
  const end = text.lastIndexOf(')');
  if (bracket === -1 || end === -1 || end <= bracket) return null;
  const inner = text.slice(bracket + 1, end).trim();
  try {
    return JSON.parse(inner);
  } catch {
    return null;
  }
}

function decodeHtml(value = '') {
  return String(value)
    .replace(/<em>/g, '')
    .replace(/<\/em>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

async function fetchJson(url, referer = 'https://www.eastmoney.com/') {
  const response = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
      Referer: referer,
    },
  });
  if (!response.ok) return null;
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function searchCompany(name) {
  const keyword = String(name || '').trim();
  if (!keyword) return null;
  const url =
    'https://searchapi.eastmoney.com/api/suggest/get?input=' +
    encodeURIComponent(keyword) +
    '&type=14&count=6';
  const data = await fetchJson(url);
  const list =
    data &&
    data.QuotationCodeTable &&
    Array.isArray(data.QuotationCodeTable.Data)
      ? data.QuotationCodeTable.Data
      : [];
  const target =
    list.find(
      (item) =>
        item.Classify === 'AStock' ||
        item.Classify === 'ABStock' ||
        item.Classify === 'Stock' ||
        item.Classify === 'AStock' ||
        item.MarketType === '2' ||
        item.MarketType === '2',
    ) || list.find((item) => item.Classify && item.Classify !== 'HK');
  if (!target) return list[0] || null;
  const code = target.Code || target.UnifiedCode || '';
  return {
    name: target.Name || keyword,
    code,
    market: target.MktNum || target.MarketType || '',
    exchangeCode: codeToExchangeCode(code),
  };
}

function codeToExchangeCode(code) {
  const value = String(code || '').padStart(6, '0');
  if (value.startsWith('6') || value.startsWith('9')) return `SH${value}`;
  if (value.startsWith('4') || value.startsWith('8')) return `BJ${value}`;
  return `SZ${value}`;
}

function normalizeReportDate(value, fallback) {
  const text = String(value || '').trim();
  const dateMatch = text.match(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/);
  if (dateMatch) return dateMatch[0].replace(/[/.]/g, '-');
  const yearMatch = text.match(/20\d{2}/);
  if (!yearMatch) return fallback || '';
  const year = yearMatch[0];
  if (text.includes('半年度') || text.includes('中报')) return `${year}-06-30`;
  if (text.includes('年度') || text.includes('年报')) return `${year}-12-31`;
  if (text.includes('第一季度') || text.includes('一季报')) return `${year}-03-31`;
  if (text.includes('第三季度') || text.includes('三季报')) return `${year}-09-30`;
  return fallback || '';
}

async function getMainFinancial(exchangeCode) {
  const data = await fetchJson(
    `https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/ZYZBAjaxNew?type=0&code=${exchangeCode}`,
    'https://emweb.securities.eastmoney.com/',
  );
  if (!data || !Array.isArray(data.data) || !data.data.length) return null;
  const item = data.data[0];
  const reportType = item.REPORT_TYPE || item.REPORT_DATE_NAME || '';
  const currentYear = String(item.REPORT_DATE || '').slice(0, 4);
  const priorYear = String(Number(currentYear) - 1);
  const prior = data.data.find(
    (entry) =>
      String(entry.REPORT_DATE || '').startsWith(priorYear) &&
      (entry.REPORT_TYPE || entry.REPORT_DATE_NAME || '') === reportType,
  );
  return {
    reportDate: String(item.REPORT_DATE || '').slice(0, 10),
    reportType: item.REPORT_TYPE || item.REPORT_DATE_NAME || '',
    revenue: toNumber(item.TOTALOPERATEREVE),
    revenueYoY: toNumber(item.TOTALOPERATEREVETZ),
    revenuePrior: toNumber(prior && prior.TOTALOPERATEREVE),
    grossProfit: toNumber(item.MLR),
    netProfit: toNumber(item.PARENTNETPROFIT),
    profitYoY: toNumber(item.PARENTNETPROFITTZ),
    netProfitPrior: toNumber(prior && prior.PARENTNETPROFIT),
    deductedNetProfit: toNumber(item.KCFJCXSYJLR),
    deductedYoY: toNumber(item.KCFJCXSYJLRTZ),
    deductedNetProfitPrior: toNumber(prior && prior.KCFJCXSYJLR),
    grossMargin: toNumber(item.XSMLL),
    grossMarginPrior: toNumber(prior && prior.XSMLL),
    netMargin: toNumber(item.XSJLL),
    netMarginPrior: toNumber(prior && prior.XSJLL),
    roe: toNumber(item.ROEJQ),
    roePrior: toNumber(prior && prior.ROEJQ),
    singleQuarterRevenueYoY: toNumber(item.DJD_TOI_YOY),
    singleQuarterProfitYoY: toNumber(item.DJD_DPNP_YOY),
    singleQuarterRevenueQoQ: toNumber(item.DJD_TOI_QOQ),
    singleQuarterProfitQoQ: toNumber(item.DJD_DPNP_QOQ),
    expenseSalesRate: toNumber(item.XSJXLYYSR),
    expenseManageRate: toNumber(item.JYXJLYYSR),
    netCashFlowPerShare: toNumber(item.MGJYXJJE),
    totalAssets: toNumber(item.ASSET_BALANCE),
    liability: toNumber(item.LIABILITY),
  };
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function getBalanceSheet(exchangeCode, dates) {
  const dateParam = Array.isArray(dates) ? dates.join(',') : String(dates || '');
  const data = await fetchJson(
    `https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/zcfzbAjaxNew?companyType=4&reportDateType=0&reportType=1&dates=${dateParam}&code=${exchangeCode}`,
    'https://emweb.securities.eastmoney.com/',
  );
  if (!data || !Array.isArray(data.data)) return [];
  return data.data.map((item) => ({
    reportDate: String(item.REPORT_DATE || '').slice(0, 10),
    accountsReceivable: toNumber(item.ACCOUNTS_RECE),
    inventory: toNumber(item.INVENTORY),
    contractLiabilities: toNumber(item.CONTRACT_LIAB),
    prepayments: toNumber(item.PREPAYMENT),
    accountsReceivableYoY: toNumber(item.ACCOUNTS_RECE_YOY),
    inventoryYoY: toNumber(item.INVENTORY_YOY),
    contractLiabilitiesYoY: toNumber(item.CONTRACT_LIAB_YOY),
    prepaymentsYoY: toNumber(item.PREPAYMENT_YOY),
  }));
}

async function getCashFlow(exchangeCode, dates) {
  const dateParam = Array.isArray(dates) ? dates.join(',') : String(dates || '');
  const data = await fetchJson(
    `https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis/xjllbAjaxNew?companyType=4&reportDateType=0&reportType=1&dates=${dateParam}&code=${exchangeCode}`,
    'https://emweb.securities.eastmoney.com/',
  );
  if (!data || !Array.isArray(data.data)) return [];
  return data.data.map((item) => ({
    reportDate: String(item.REPORT_DATE || '').slice(0, 10),
    operatingCashFlow: toNumber(item.NETCASH_OPERATE),
    salesCash: toNumber(item.SALES_SERVICES),
    buyGoodsCash: toNumber(item.BUY_SERVICES),
  }));
}

async function enrichCompany(name, reportDate, stockCode) {
  let company = null;
  if (stockCode) {
    company = {
      name: name || stockCode,
      code: stockCode,
      market: '',
      exchangeCode: codeToExchangeCode(stockCode),
    };
  } else {
    company = await searchCompany(name);
  }
  if (!company || !company.code) return null;
  const financial = await getMainFinancial(company.exchangeCode);
  if (!financial) return { company };

  const currentDate = normalizeReportDate(
    reportDate,
    financial.reportDate || new Date().toISOString().slice(0, 10),
  );
  const currentYear = currentDate.slice(0, 4);
  const previousYear = String(Number(currentYear) - 1);
  const monthDay = currentDate.slice(4);
  const priorDate = `${previousYear}${monthDay}`;

  const [balance, cashflow] = await Promise.all([
    getBalanceSheet(company.exchangeCode, [currentDate, priorDate]),
    getCashFlow(company.exchangeCode, [currentDate, priorDate]),
  ]);

  return {
    company,
    financial,
    balance,
    cashflow,
  };
}

async function searchEastmoney(query) {
  const keyword = String(query || '').trim();
  if (!keyword) return [];
  const param = JSON.stringify({
    uid: '',
    keyword,
    type: ['cmsArticleWebOld'],
    client: 'web',
    clientType: 'web',
    clientVersion: 'curr',
    param: {
      cmsArticleWebOld: {
        searchScope: 'default',
        sort: 'default',
        pageIndex: 1,
        pageSize: 12,
        preTag: '<em>',
        postTag: '</em>',
      },
    },
  });
  const response = await fetch(
    'https://search-api-web.eastmoney.com/search/jsonp?cb=cb' +
      '&param=' +
      encodeURIComponent(param),
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
        Referer: 'https://so.eastmoney.com/',
      },
    },
  );
  if (!response.ok) return [];
  const text = await response.text();
  const data = parseJsonp(text, 'cb(');
  const list =
    data && data.result && data.result.cmsArticleWebOld
      ? data.result.cmsArticleWebOld
      : [];
  return list.map((item) => ({
    title: decodeHtml(item.title),
    content: decodeHtml(item.content),
    source: item.mediaName || '东方财富',
    date: item.date || '',
    url: item.url || '',
  }));
}

async function searchCninfo(query, stockCode) {
  const keyword = String(query || '').trim();
  if (!keyword) return [];
  const searchKey = stockCode ? `${stockCode} ${keyword}` : keyword;
  const response = await fetch(
    'http://www.cninfo.com.cn/new/fulltextSearch/full?searchkey=' +
      encodeURIComponent(searchKey) +
      '&sdate=&edate=&isfulltext=false&sortName=pubdate&sortType=desc&pageNum=1&pageSize=10&callback=cb',
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
        Referer: 'http://www.cninfo.com.cn/new/index.jsp',
      },
    },
  );
  if (!response.ok) return [];
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = parseJsonp(text, 'cb(');
  }
  const list = data && Array.isArray(data.announcements) ? data.announcements : [];
  return list.map((item) => ({
    title: decodeHtml(item.announcementTitle || item.shortTitle || ''),
    company: item.secName || '',
    code: item.secCode || '',
    date: item.announcementTime
      ? new Date(Number(item.announcementTime)).toISOString().slice(0, 10)
      : '',
    url: item.adjunctUrl
      ? `http://static.cninfo.com.cn/${item.adjunctUrl}`
      : 'http://www.cninfo.com.cn/new/index.jsp',
  }));
}

async function fetchSinaQuote(symbol) {
  const safe = String(symbol).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const response = await fetch(`https://hq.sinajs.cn/list=nf_${safe}`, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
      Referer: 'https://finance.sina.com.cn',
    },
  });
  if (!response.ok) return null;
  const text = await response.text();
  const match = text.match(new RegExp(`var hq_str_nf_${safe}="([^"]*)"`));
  if (!match) return null;
  const fields = match[1].split(',');
  const name = fields[0] || safe;
  const last = Number(fields[8] || fields[5] || 0);
  const prev = Number(fields[5] || fields[9] || 0);
  const change = prev ? ((last - prev) / prev) * 100 : 0;
  return {
    symbol: safe,
    name,
    last,
    prevSettle: prev,
    changePct: Number(change.toFixed(2)),
    date: fields[17] || '',
  };
}

async function fetchSinaKline(symbol, limit = 120) {
  const safe = String(symbol).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const response = await fetch(
    `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_t=/InnerFuturesNewService.getDailyKLine?symbol=${safe}`,
    {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
        Referer: 'https://finance.sina.com.cn',
      },
    },
  );
  if (!response.ok) return [];
  const text = await response.text();
  const data = parseJsonp(text, 'var _t=(');
  if (!Array.isArray(data)) return [];
  const max = Math.max(10, Math.min(Number(limit) || 120, 500));
  return data.slice(-max).map((item) => ({
    date: item.d,
    open: Number(item.o),
    high: Number(item.h),
    low: Number(item.l),
    close: Number(item.c),
    volume: Number(item.v || 0),
  }));
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.join(
    PUBLIC_DIR,
    path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''),
  );
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, time: new Date().toISOString() });
      return;
    }

    if (url.pathname === '/api/config' && req.method === 'GET') {
      const config = readConfig();
      sendJson(res, 200, {
        dataSource: config.dataSource,
        llm: {
          baseUrl: config.llm.baseUrl,
          apiKey: maskSecret(config.llm.apiKey),
          model: config.llm.model,
          hasApiKey: Boolean(config.llm.apiKey),
        },
        search: {
          provider: config.search.provider,
          apiKey: maskSecret(config.search.apiKey),
          hasApiKey: Boolean(config.search.apiKey),
        },
      });
      return;
    }

    if (url.pathname === '/api/config' && req.method === 'POST') {
      const body = await readBody(req);
      const input = body ? JSON.parse(body) : {};
      const current = readConfig();
      const next = {
        dataSource: input.dataSource || current.dataSource || 'free',
        llm: {
          baseUrl: input.llm?.baseUrl ?? current.llm.baseUrl,
          apiKey: input.llm?.apiKey === undefined ? current.llm.apiKey : input.llm.apiKey,
          model: input.llm?.model ?? current.llm.model,
        },
        search: {
          provider: input.search?.provider || current.search.provider || 'eastmoney',
          apiKey: input.search?.apiKey === undefined ? current.search.apiKey : input.search.apiKey,
        },
      };
      writeConfig(next);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/search') {
      const results = await searchEastmoney(url.searchParams.get('q'));
      sendJson(res, 200, { results });
      return;
    }

    if (url.pathname === '/api/cninfo') {
      const results = await searchCninfo(
        url.searchParams.get('q'),
        url.searchParams.get('stockCode') || '',
      );
      sendJson(res, 200, { results });
      return;
    }

    if (url.pathname === '/api/company') {
      const company = await searchCompany(url.searchParams.get('name'));
      sendJson(res, 200, { company });
      return;
    }

    if (url.pathname === '/api/enrich') {
      const data = await enrichCompany(
        url.searchParams.get('name'),
        url.searchParams.get('date') || '',
        url.searchParams.get('stockCode') || '',
      );
      sendJson(res, 200, { data });
      return;
    }

    if (url.pathname === '/api/commodity-quote') {
      const quote = await fetchSinaQuote(url.searchParams.get('symbol'));
      sendJson(res, 200, { quote });
      return;
    }

    if (url.pathname === '/api/commodity-kline') {
      const kline = await fetchSinaKline(
        url.searchParams.get('symbol'),
        Number(url.searchParams.get('limit') || 120),
      );
      sendJson(res, 200, { kline });
      return;
    }

    serveStatic(req, res);
  } catch (error) {
    sendJson(res, 500, {
      error: String((error && error.message) || error),
    });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`财报分析工具已启动：http://localhost:${PORT}`);
});
