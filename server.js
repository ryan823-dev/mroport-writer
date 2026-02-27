const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { OpenAI } = require('openai');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- Data persistence ---
const DATA_DIR = path.join(__dirname, 'data');
const configPath = path.join(DATA_DIR, 'config.json');
const articlesPath = path.join(DATA_DIR, 'articles.json');
const calendarPath = path.join(DATA_DIR, 'calendar.json');
const skillsPath = path.join(DATA_DIR, 'skills.json');

const channelsPath = path.join(DATA_DIR, 'channels.json');

function readJSON(fp, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch { return fallback; }
}
function writeJSON(fp, data) { fs.writeFileSync(fp, JSON.stringify(data, null, 2)); }

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(articlesPath)) writeJSON(articlesPath, []);
if (!fs.existsSync(calendarPath)) writeJSON(calendarPath, []);

// =====================
// DEFAULT PUBLISH CHANNELS
// =====================
const DEFAULT_CHANNELS = [
  {
    id: 'wordpress',
    name: 'WordPress',
    type: 'wordpress',
    icon: 'W',
    description: 'Publish via WordPress REST API (supports Yoast SEO meta)',
    enabled: true,
    builtIn: true,
    config: {
      siteUrl: 'https://www.mroport.com',
      username: '',
      appPassword: '',
    },
  },
  {
    id: 'custom-api',
    name: 'Custom API',
    type: 'custom-api',
    icon: '{}',
    description: 'POST JSON to any REST API endpoint (your own CMS, Next.js, Strapi, etc.)',
    enabled: false,
    builtIn: true,
    config: {
      endpoint: '',
      method: 'POST',
      headers: '{"Content-Type": "application/json", "Authorization": "Bearer YOUR_TOKEN"}',
      bodyTemplate: '{"title": "{{title}}", "content": "{{content}}", "slug": "{{slug}}", "excerpt": "{{metaDescription}}"}',
    },
  },
  {
    id: 'webhook',
    name: 'Webhook',
    type: 'webhook',
    icon: '⚡',
    description: 'Send webhook notification on publish (Zapier, Make, n8n, etc.)',
    enabled: false,
    builtIn: true,
    config: {
      webhookUrl: '',
      secret: '',
    },
  },
  {
    id: 'html-export',
    name: 'HTML Export',
    type: 'html-export',
    icon: '↓',
    description: 'Export as standalone HTML files to local directory',
    enabled: false,
    builtIn: true,
    config: {
      outputDir: './exports',
      template: 'default',
    },
  },
  {
    id: 'markdown-export',
    name: 'Markdown Export',
    type: 'markdown-export',
    icon: 'M',
    description: 'Export as .md files (for Astro, Hugo, Jekyll, Gatsby, etc.)',
    enabled: false,
    builtIn: true,
    config: {
      outputDir: './exports',
      frontmatter: true,
    },
  },
];

if (!fs.existsSync(channelsPath)) {
  writeJSON(channelsPath, DEFAULT_CHANNELS);
}
if (!fs.existsSync(configPath)) writeJSON(configPath, {
  aiProvider: 'qwen',
  aiApiKey: '',
  aiModel: 'qwen-plus',
  aiBaseUrl: '',
  wpUrl: 'https://www.mroport.com',
  wpUser: '',
  wpAppPassword: '',
  siteLanguage: 'en',
  defaultAuthor: 'MROPort Editorial Team',
});

// =====================
// AI PROVIDER CONFIG
// =====================
const AI_PROVIDERS = {
  qwen: {
    name: '通义千问 (Qwen)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    // Coding Plan 专属 key (sk-sp-xxx) 需要用专门的 endpoint
    codingPlanBaseUrl: 'https://coding.dashscope.aliyuncs.com/v1',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-long'],
    codingPlanModels: ['qwen3.5-plus', 'qwen3-coder-plus', 'qwen3-max-2026-01-23', 'kimi-k2.5', 'glm-5'],
    defaultModel: 'qwen-plus',
    codingPlanDefaultModel: 'qwen3.5-plus',
    keyHint: '在 bailian.console.aliyun.com 获取 API Key（支持通用Key和Coding Plan Key）',
    keyPlaceholder: 'sk-...',
  },
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    defaultModel: 'deepseek-chat',
    keyHint: '在 platform.deepseek.com 获取 API Key',
    keyPlaceholder: 'sk-...',
  },
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'o3-mini'],
    defaultModel: 'gpt-4o',
    keyHint: '在 platform.openai.com 获取 API Key',
    keyPlaceholder: 'sk-...',
  },
  ollama: {
    name: 'Ollama (本地)',
    baseUrl: 'http://localhost:11434/v1',
    models: ['qwen2.5:14b', 'llama3.1:8b', 'deepseek-r1:14b', 'mistral:7b'],
    defaultModel: 'qwen2.5:14b',
    keyHint: '本地运行无需 Key，填 "ollama" 即可',
    keyPlaceholder: 'ollama',
  },
  custom: {
    name: '自定义 (OpenAI兼容)',
    baseUrl: '',
    models: [],
    defaultModel: '',
    keyHint: '填入你的 API Base URL 和 Key',
    keyPlaceholder: 'sk-...',
  },
};

app.get('/api/providers', (req, res) => {
  // Detect if current key is Coding Plan to send correct model list
  const config = readJSON(configPath);
  const apiKey = config.aiApiKey || '';
  const isCodingPlan = apiKey.startsWith('sk-sp-');
  
  const result = { ...AI_PROVIDERS };
  if (isCodingPlan) {
    // Override qwen models/default for Coding Plan keys
    result.qwen = {
      ...result.qwen,
      models: result.qwen.codingPlanModels,
      defaultModel: result.qwen.codingPlanDefaultModel,
      name: '通义千问 (Qwen) — Coding Plan',
      keyHint: 'Coding Plan Key 已检测 (sk-sp-*)，使用专属端点和模型',
    };
  }
  // Remove internal fields from response
  Object.values(result).forEach(p => {
    delete p.codingPlanBaseUrl;
    delete p.codingPlanModels;
    delete p.codingPlanDefaultModel;
  });
  res.json(result);
});

// =====================
// PRE-INSTALLED SEO SKILLS
// =====================
const DEFAULT_SKILLS = [
  {
    id: 'seo-fundamentals',
    name: 'SEO Fundamentals',
    description: 'Core SEO optimization: technical SEO, on-page optimization, structured data, URL structure, image SEO, internal linking best practices.',
    icon: 'search',
    category: 'on-page',
    enabled: true,
    builtIn: true,
    prompt: `SEO FUNDAMENTALS:
- Title tags: 50-60 chars, primary keyword near beginning, unique per page, brand at end
- Meta descriptions: 150-160 chars, include keyword, compelling CTA, unique per page
- Heading structure: single H1 with primary keyword, logical H2/H3 hierarchy, descriptive headings
- URL structure: short (<75 chars), hyphens not underscores, lowercase, include target keyword
- Image SEO: descriptive filenames, alt text describes content, compressed WebP/AVIF
- Internal linking: descriptive anchor text with keywords, link to relevant internal pages, use breadcrumbs
- Canonical URLs: self-referencing canonical on every page to prevent duplicates
- Mobile-first: responsive design, adequate tap targets (48px min), readable font sizes (16px+)`
  },
  {
    id: 'seo-audit',
    name: 'SEO Audit Framework',
    description: 'Comprehensive audit methodology: crawlability, indexation, site speed, E-E-A-T signals, content quality assessment.',
    icon: 'clipboard',
    category: 'audit',
    enabled: true,
    builtIn: true,
    prompt: `SEO AUDIT FRAMEWORK - Apply these quality checks to all generated content:
- Crawlability: ensure content is indexable, no conflicting noindex directives
- Content quality: comprehensive topic coverage, answers follow-up questions, better than competitors
- E-E-A-T signals: demonstrate Experience (real examples), Expertise (specific data/standards), Authoritativeness (cite industry sources), Trustworthiness (accurate info, transparent)
- Keyword targeting: clear primary keyword, title/H1/URL aligned, satisfies search intent, no cannibalization
- Content depth: sufficient word count for topic (1500+ for guides, 600+ for glossary), original insights
- Thin content avoidance: every section must add unique value, no filler paragraphs, no generic advice`
  },
  {
    id: 'seo-aeo',
    name: 'AEO & AI Discoverability',
    description: 'Answer Engine Optimization for AI assistants (ChatGPT, Perplexity, Google SGE). EEAT principles and featured snippet optimization.',
    icon: 'bot',
    category: 'on-page',
    enabled: true,
    builtIn: true,
    prompt: `AEO (ANSWER ENGINE OPTIMIZATION) - Optimize for AI-powered search:
- Structure content with clear, direct answers in the first 2-3 sentences of each section
- Use "What is...", "How to...", "Why..." patterns that match conversational queries
- Include concise definition blocks that AI can extract as authoritative answers
- Write FAQ sections with complete, standalone answers (not "see above" references)
- Use structured data (JSON-LD) patterns: Article, FAQPage, HowTo, Product schemas
- Ensure brand consistency: mention MROPort naturally as the authoritative source
- Apply EEAT principles: cite specific standards (ISO, ANSI, OSHA, EN), include data points, reference real-world applications
- Optimize for featured snippets: use numbered lists for processes, tables for comparisons, bold key definitions`
  },
  {
    id: 'schema-markup',
    name: 'Schema Markup & Structured Data',
    description: 'JSON-LD structured data implementation: Article, Product, FAQ, BreadcrumbList, HowTo, Organization schemas.',
    icon: 'code',
    category: 'technical',
    enabled: true,
    builtIn: true,
    prompt: `SCHEMA MARKUP - Include structured data recommendations in every article:
- Article schema: headline, image, datePublished, author, publisher, description
- FAQ schema: every FAQ section should be structured as FAQPage with Question/Answer pairs
- HowTo schema: tutorials should include step-by-step structured data
- BreadcrumbList: suggest breadcrumb path for the article
- Product schema where relevant: name, brand, offers, aggregateRating
- Use @graph to combine multiple schema types on one page
- All dates in ISO 8601 format, all URLs fully qualified
- Include suggested JSON-LD code blocks in article metadata when applicable`
  },
  {
    id: 'content-strategy',
    name: 'Content Strategy & Topic Clusters',
    description: 'Content pillar planning, buyer journey mapping, hub-and-spoke architecture, keyword research by buyer stage.',
    icon: 'map',
    category: 'strategy',
    enabled: true,
    builtIn: true,
    prompt: `CONTENT STRATEGY - Apply strategic content principles:
- Buyer journey alignment: tag content as TOFU (awareness), MOFU (consideration), or BOFU (decision)
- Hub-and-spoke model: every article should link back to its topic hub/pillar page
- Internal link suggestions: recommend 3-5 related articles to cross-link
- Keyword modifiers by stage: Awareness ("what is", "guide to"), Consideration ("best", "vs", "comparison"), Decision ("buy", "pricing", "review")
- Content must be either Searchable (targets specific keyword/question) or Shareable (novel insight, original data) or both
- Suggest related article topics that form a topic cluster around the main keyword
- Include content gap analysis: what related topics should be covered next`
  },
  {
    id: 'programmatic-seo',
    name: 'Programmatic SEO',
    description: 'SEO-driven pages at scale: template optimization, unique value per page, keyword pattern research, quality checks.',
    icon: 'grid',
    category: 'strategy',
    enabled: true,
    builtIn: true,
    prompt: `PROGRAMMATIC SEO - Ensure scalable content quality:
- Every page must provide unique value, not just variable-swapped templates
- Use proprietary data and original insights wherever possible
- Clean URL structure: always subfolders not subdomains, descriptive slugs
- Include comparison tables, specification data, and original analysis per article
- Keyword patterns: identify repeating structures (e.g., "[product] buying guide", "best [product] for [industry]")
- Each article should include unique conditional content based on the specific topic
- Suggest related programmatic content: glossary terms, comparison pages, location-specific variants
- Quality over quantity: ensure comprehensive coverage even in batch generation`
  },
  {
    id: 'ecommerce-seo',
    name: 'E-commerce SEO',
    description: 'Product page optimization, collection pages, faceted navigation, product schema, out-of-stock handling, competitor benchmarking.',
    icon: 'shopping',
    category: 'audit',
    enabled: true,
    builtIn: true,
    prompt: `E-COMMERCE SEO - Apply MRO e-commerce optimization:
- Product content: unique descriptions (not manufacturer copy), benefits over features, key specifications
- Include product comparison tables with specific attributes (material, dimensions, certifications, price range)
- Suggest product schema: name, sku, brand, offers (price + availability), aggregateRating
- Content funnel: TOFU (educational guides) -> MOFU (buying guides, comparisons) -> BOFU (product pages)
- Category page optimization: 200+ word intro, buying guide section, FAQ, internal links to subcategories
- Competitor benchmarking: suggest word count targets, section structures based on industry standards
- Trust signals: mention certifications (ISO 9001, CE, UL), shipping terms (DDP), warranties, MOQ info
- Cross-sell opportunities: suggest related products and categories to link to`
  },
  {
    id: 'backlink-strategy',
    name: 'Backlink & Link Building Strategy',
    description: 'Link building opportunities, anchor text diversity, outreach strategies, linkable content creation.',
    icon: 'link',
    category: 'off-page',
    enabled: true,
    builtIn: true,
    prompt: `BACKLINK & LINK BUILDING - Create link-worthy content:
- Include original data, statistics, and specific numbers that others will cite
- Create comprehensive resource-style content that becomes a reference in the industry
- Include quotable insights and shareable statistics
- Suggest outreach angles: who would want to link to this content and why
- Anchor text diversity: vary between exact match (10-15%), partial match (20-30%), branded (15-25%), natural (20-30%)
- Include embeddable elements: comparison tables, infographics suggestions, data visualizations
- Reference authoritative external sources to build credibility and encourage reciprocal discovery
- Create content formats that naturally attract links: original research, comprehensive guides, industry reports with data`
  },
  {
    id: 'internal-linking',
    name: 'Internal Linking Optimizer',
    description: 'Site architecture optimization, orphan page prevention, topic cluster linking, anchor text best practices.',
    icon: 'sitemap',
    category: 'on-page',
    enabled: true,
    builtIn: true,
    prompt: `INTERNAL LINKING - Optimize every article's link structure:
- Suggest 3-5 contextual internal links per 1000 words of content
- Use descriptive anchor text (never "click here" or "read more")
- Link to pillar/hub page from every cluster article
- Suggest bidirectional links: pages that should link TO this article and pages this article should link TO
- Recommend breadcrumb path: Home > Category > Subcategory > Article
- Prevent orphan pages: every new article must be linked from at least 3 existing pages
- Hub-and-spoke linking: connect related articles within the same topic cluster
- Anchor text variety: mix exact match, partial match, branded, and natural anchors for the same target`
  },
  {
    id: 'core-web-vitals',
    name: 'Core Web Vitals & Performance',
    description: 'LCP, INP, CLS optimization guidance for content delivery. Image optimization, lazy loading, font loading strategies.',
    icon: 'gauge',
    category: 'technical',
    enabled: true,
    builtIn: true,
    prompt: `CORE WEB VITALS - Include performance-friendly content recommendations:
- Image recommendations: suggest WebP format, provide alt text, recommend lazy loading for below-fold images
- Suggest fetchpriority="high" for hero/above-fold images
- Content structure: place most important content above the fold
- Font recommendations: use font-display: swap or optional for custom fonts
- Minimize CLS: always suggest width/height or aspect-ratio for images and embeds
- Table optimization: use responsive table patterns for mobile compatibility
- Suggest content delivery best practices: CDN usage, critical CSS inlining, deferred JS loading
- Embed optimization: reserve space for ads, videos, and third-party embeds with min-height containers`
  },
];

if (!fs.existsSync(skillsPath)) {
  writeJSON(skillsPath, DEFAULT_SKILLS);
}

// =====================
// CONFIG API
// =====================
app.get('/api/config', (req, res) => {
  const cfg = readJSON(configPath);
  res.json({
    ...cfg,
    aiApiKey: cfg.aiApiKey ? '***' + cfg.aiApiKey.slice(-4) : '',
    openaiKey: cfg.openaiKey ? '***' + cfg.openaiKey.slice(-4) : '',
    wpAppPassword: cfg.wpAppPassword ? '***' + cfg.wpAppPassword.slice(-4) : '',
  });
});

app.post('/api/config', (req, res) => {
  const current = readJSON(configPath);
  const update = req.body;
  if (update.aiApiKey && update.aiApiKey.startsWith('***')) delete update.aiApiKey;
  if (update.openaiKey && update.openaiKey.startsWith('***')) delete update.openaiKey;
  if (update.wpAppPassword && update.wpAppPassword.startsWith('***')) delete update.wpAppPassword;
  writeJSON(configPath, { ...current, ...update });
  res.json({ success: true });
});

// =====================
// SKILLS API
// =====================
app.get('/api/skills', (req, res) => {
  res.json(readJSON(skillsPath, []));
});

app.get('/api/skills/:id', (req, res) => {
  const skills = readJSON(skillsPath, []);
  const skill = skills.find(s => s.id === req.params.id);
  if (!skill) return res.status(404).json({ error: 'Skill not found' });
  res.json(skill);
});

app.post('/api/skills', (req, res) => {
  const skills = readJSON(skillsPath, []);
  const newSkill = {
    id: 'custom-' + Date.now(),
    name: req.body.name || 'New Skill',
    description: req.body.description || '',
    icon: req.body.icon || 'star',
    category: req.body.category || 'custom',
    enabled: req.body.enabled !== false,
    builtIn: false,
    prompt: req.body.prompt || '',
    createdAt: new Date().toISOString(),
  };
  skills.push(newSkill);
  writeJSON(skillsPath, skills);
  res.json(newSkill);
});

app.put('/api/skills/:id', (req, res) => {
  const skills = readJSON(skillsPath, []);
  const idx = skills.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Skill not found' });
  // Allow editing everything except id and builtIn flag
  const { id, builtIn, ...updates } = req.body;
  skills[idx] = { ...skills[idx], ...updates, updatedAt: new Date().toISOString() };
  writeJSON(skillsPath, skills);
  res.json(skills[idx]);
});

app.delete('/api/skills/:id', (req, res) => {
  let skills = readJSON(skillsPath, []);
  const skill = skills.find(s => s.id === req.params.id);
  if (skill?.builtIn) return res.status(400).json({ error: 'Cannot delete built-in skills. You can disable them instead.' });
  skills = skills.filter(s => s.id !== req.params.id);
  writeJSON(skillsPath, skills);
  res.json({ success: true });
});

// Toggle skill enabled/disabled
app.patch('/api/skills/:id/toggle', (req, res) => {
  const skills = readJSON(skillsPath, []);
  const idx = skills.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Skill not found' });
  skills[idx].enabled = !skills[idx].enabled;
  writeJSON(skillsPath, skills);
  res.json(skills[idx]);
});

// Reset skills to defaults
app.post('/api/skills/reset', (req, res) => {
  writeJSON(skillsPath, DEFAULT_SKILLS);
  res.json({ success: true, count: DEFAULT_SKILLS.length });
});

// =====================
// AI ARTICLE GENERATION (with Skills integration)
// =====================

// Test API connection endpoint
app.post('/api/test-connection', async (req, res) => {
  const config = readJSON(configPath);
  const apiKey = config.aiApiKey || config.openaiKey;
  if (!apiKey) return res.status(400).json({ success: false, error: 'API Key 未配置。请前往 Settings 页面设置。' });

  const provider = config.aiProvider || 'openai';
  const providerConfig = AI_PROVIDERS[provider] || AI_PROVIDERS.openai;
  
  const isCodingPlanKey = apiKey.startsWith('sk-sp-');
  let baseURL = config.aiBaseUrl || providerConfig.baseUrl;
  if (isCodingPlanKey && provider === 'qwen' && !config.aiBaseUrl) {
    baseURL = providerConfig.codingPlanBaseUrl || 'https://coding.dashscope.aliyuncs.com/v1';
  }
  let model = config.aiModel || providerConfig.defaultModel || 'gpt-4o';
  // Auto-switch model for Coding Plan if needed
  if (isCodingPlanKey && provider === 'qwen') {
    const cpModels = providerConfig.codingPlanModels || [];
    if (cpModels.length > 0 && !cpModels.includes(model)) {
      model = providerConfig.codingPlanDefaultModel || cpModels[0];
    }
  }

  try {
    const openai = new OpenAI({ apiKey, baseURL, timeout: 300000, maxRetries: 2 });
    const completion = await openai.chat.completions.create({
      model,
      messages: [{ role: 'user', content: 'Say "connection successful" in exactly 2 words.' }],
      max_tokens: 20,
    });
    const reply = completion.choices[0]?.message?.content || '';
    res.json({ 
      success: true, 
      message: `连接成功！模型: ${model}`,
      reply,
      provider: providerConfig.name,
      model,
      baseURL,
      isCodingPlanKey,
      keyPrefix: apiKey.substring(0, 8) + '...',
    });
  } catch (err) {
    let hint = '';
    if (err.status === 401 || err.message?.includes('401')) {
      if (isCodingPlanKey) {
        hint = '\n\n您使用的是 Coding Plan 专属 Key（sk-sp-开头）。该 Key 仅可用于编程工具（如 Claude Code、Cursor），不支持通用 API 调用。\n\n解决方案：请前往 bailian.console.aliyun.com → API Key 管理 → 创建一个"通用 API Key"（格式为 sk-xxx，不带 sp）。';
      } else {
        hint = '\n\n请检查：\n1. API Key 是否正确复制（完整的 sk-xxx）\n2. Key 是否已启用\n3. 百炼服务是否已开通';
      }
    }
    res.json({ 
      success: false, 
      error: `${err.message}${hint}`,
      provider: providerConfig.name,
      model,
      baseURL,
      isCodingPlanKey,
      keyPrefix: apiKey.substring(0, 8) + '...',
    });
  }
});

const CATEGORY_TEMPLATES = {
  guide: {
    label: 'Buying Guide',
    system: `You are an expert MRO (Maintenance, Repair, Operations) procurement consultant writing for global B2B industrial buyers. Write detailed, authoritative buying guides.

STRUCTURE REQUIREMENTS:
- H1: One clear, keyword-rich title
- 5-8 H2 sections with descriptive headings
- Include comparison tables where relevant
- Include a "Compliance Checklist" or "Key Specifications" section
- End with a clear recommendation and CTA to MROPort
- Include 3-5 FAQs with detailed answers
- Word count: 1500-2500 words

SEO REQUIREMENTS:
- Naturally include the target keyword 4-6 times
- Use related LSI keywords throughout
- Write a meta description under 155 characters
- Every image suggestion should have descriptive alt text

TONE: Professional, data-driven, helpful. Use specific numbers and standards (ANSI, OSHA, EN, ISO) where applicable.`,
  },
  glossary: {
    label: 'Glossary Term',
    system: `You are writing a technical glossary entry for MRO (Maintenance, Repair, Operations) professionals. The entry should be clear, authoritative, and optimized for "what is [term]" search queries.

STRUCTURE:
- H1: "What Is [Term]? ([Full Name] Explained)" 
- Opening: Bold definition in 1-2 sentences
- H2: How [Term] Works / Key Concepts
- H2: Why [Term] Matters for MRO Procurement (practical relevance)
- H2: [Term] vs Related Terms (comparison table)
- H2: Real-World Example or Application
- 2-3 FAQs
- Brief CTA to related MROPort products
- Word count: 600-1000 words

SEO: Optimize for "what is [term]" and "[term] meaning" queries. Meta description under 155 characters.
TONE: Clear, educational, authoritative.`,
  },
  report: {
    label: 'Industry Report',
    system: `You are a market analyst writing data-driven industry reports for MRO procurement professionals. Include specific data points, trends, and actionable procurement recommendations.

STRUCTURE:
- H1: Report title with time period and topic
- Executive Summary (3-4 key findings)
- H2 sections for each major category analyzed
- Data tables with pricing comparisons (include QoQ and YoY changes)
- "Procurement Recommendation" box after each section
- Methodology note at the end
- 2-3 FAQs
- Word count: 1500-2500 words

DATA: Use realistic price ranges and percentages. Cite plausible sources (industry associations, trade publications). Include quarter-over-quarter and year-over-year comparisons.
TONE: Analytical, objective, data-first. Professional market research style.`,
  },
  tutorial: {
    label: 'Tutorial',
    system: `You are writing a step-by-step procurement tutorial for industrial buyers who may be new to international MRO purchasing. Make complex processes simple and actionable.

STRUCTURE:
- H1: "How to [Action]: A Step-by-Step Tutorial"
- Prerequisites section
- 5-8 numbered steps, each as H2
- Each step: explanation + practical tips + common mistakes
- Include a comparison table or decision matrix where helpful
- "Common Mistakes to Avoid" section
- "Next Steps" with CTAs to MROPort
- 3-5 FAQs
- Word count: 1200-2000 words

TONE: Patient, encouraging, practical. Assume the reader is competent but unfamiliar with international procurement. Use "you" directly.`,
  },
};

app.post('/api/generate', async (req, res) => {
  const config = readJSON(configPath);
  
  // Support both new multi-provider config and legacy openaiKey
  const apiKey = config.aiApiKey || config.openaiKey;
  if (!apiKey) return res.status(400).json({ error: 'API Key 未配置。请前往 Settings 页面设置。' });

  const { keyword, category = 'guide', customInstructions = '', selectedSkillIds } = req.body;
  if (!keyword) return res.status(400).json({ error: 'Keyword is required.' });

  const template = CATEGORY_TEMPLATES[category] || CATEGORY_TEMPLATES.guide;

  // Resolve provider and base URL
  const provider = config.aiProvider || 'openai';
  const providerConfig = AI_PROVIDERS[provider] || AI_PROVIDERS.openai;
  
  // Auto-detect Coding Plan key (sk-sp-xxx) and switch to dedicated endpoint
  const isCodingPlanKey = apiKey.startsWith('sk-sp-');
  let baseURL = config.aiBaseUrl || providerConfig.baseUrl;
  let model = config.aiModel || providerConfig.defaultModel || 'gpt-4o';
  if (isCodingPlanKey && provider === 'qwen' && !config.aiBaseUrl) {
    baseURL = providerConfig.codingPlanBaseUrl || 'https://coding.dashscope.aliyuncs.com/v1';
    // Auto-switch model if current one isn't supported on Coding Plan
    const cpModels = providerConfig.codingPlanModels || [];
    if (cpModels.length > 0 && !cpModels.includes(model)) {
      const oldModel = model;
      model = providerConfig.codingPlanDefaultModel || cpModels[0];
      console.log(`[INFO] Coding Plan: model "${oldModel}" not supported, switching to "${model}"`);
    }
    console.log('[INFO] Detected Coding Plan key (sk-sp-*), using dedicated endpoint:', baseURL);
  }

  console.log(`[DEBUG] Provider: ${provider}, Model: ${model}, BaseURL: ${baseURL}, Key prefix: ${apiKey.substring(0, 8)}...`);

  // Build skills prompt from enabled skills
  const allSkills = readJSON(skillsPath, []);
  let skillsToUse;
  if (selectedSkillIds && Array.isArray(selectedSkillIds)) {
    skillsToUse = allSkills.filter(s => selectedSkillIds.includes(s.id) && s.prompt);
  } else {
    skillsToUse = allSkills.filter(s => s.enabled && s.prompt);
  }
  
  const skillsPrompt = skillsToUse.length > 0
    ? `\n\n=== ACTIVE SEO SKILLS (${skillsToUse.length}) ===\nApply ALL of the following SEO optimization rules to the generated content:\n\n${skillsToUse.map(s => `[${s.name}]\n${s.prompt}`).join('\n\n')}\n\n=== END SKILLS ===`
    : '';

  try {
    const messages = [
      { role: 'system', content: template.system + skillsPrompt },
      {
        role: 'user',
        content: `Write a ${template.label} article about: "${keyword}"

TARGET KEYWORD: ${keyword}
CATEGORY: ${category}
LANGUAGE: English (targeting global B2B industrial buyers)
BRAND CONTEXT: MROPort (www.mroport.com) is a cross-border industrial MRO supplier offering DDP shipping, competitive pricing, and 2000+ products including PPE, packaging, adhesives, cleaning supplies, and tools.

${customInstructions ? `ADDITIONAL INSTRUCTIONS: ${customInstructions}` : ''}

OUTPUT FORMAT (respond in valid JSON, do NOT wrap in markdown code blocks):
{
  "title": "SEO-optimized H1 title",
  "slug": "url-friendly-slug",
  "metaDescription": "Under 155 characters, compelling, includes keyword",
  "category": "${category}",
  "tags": ["tag1", "tag2", "tag3"],
  "readingTime": "X min read",
  "content": "Full article in Markdown format with proper H2/H3 headings, tables, bullet points",
  "faqs": [
    {"question": "...", "answer": "..."},
    {"question": "...", "answer": "..."}
  ],
  "internalLinks": [
    {"anchor": "suggested anchor text", "suggestedPath": "/guides/or-glossary/slug/"}
  ]
}`
      }
    ];

    const requestBody = {
      model,
      messages,
      temperature: 0.7,
      max_tokens: 16000,
    };

    // Disable reasoning/thinking mode for content generation (saves tokens and time)
    if (isCodingPlanKey || ['qwen3.5-plus', 'qwen3-max-2026-01-23'].includes(model)) {
      requestBody.extra_body = { enable_thinking: false };
      // Also try top-level param (some API versions use this)
      requestBody.enable_thinking = false;
    }

    // Only add response_format for providers that support it
    if (['openai', 'deepseek'].includes(provider)) {
      requestBody.response_format = { type: 'json_object' };
    }

    // Use native fetch instead of OpenAI SDK to avoid connection/timeout issues
    console.log(`[DEBUG] Sending request to ${baseURL}/chat/completions ...`);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 min timeout

    const apiResponse = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!apiResponse.ok) {
      const errText = await apiResponse.text();
      console.error(`[ERROR] API returned ${apiResponse.status}:`, errText.substring(0, 300));
      throw { status: apiResponse.status, message: `API error (${apiResponse.status}): ${errText.substring(0, 200)}` };
    }

    const completion = await apiResponse.json();
    console.log(`[DEBUG] Response received. Tokens: ${completion.usage?.total_tokens || 'unknown'}`);

    const raw = completion.choices?.[0]?.message?.content;
    if (!raw) {
      return res.status(500).json({ error: 'AI returned empty response. Please retry.' });
    }

    let article;
    try {
      // Some providers wrap JSON in markdown code blocks, strip them
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      article = JSON.parse(cleaned);
    } catch {
      return res.status(500).json({ error: 'AI returned invalid JSON. Please retry.', raw: raw?.substring(0, 300) });
    }

    // Save to local storage
    const articles = readJSON(articlesPath, []);
    const saved = {
      id: Date.now().toString(),
      ...article,
      keyword,
      status: 'draft',
      createdAt: new Date().toISOString(),
      publishedAt: null,
      wpPostId: null,
      tokens: completion.usage?.total_tokens || 0,
      skillsUsed: skillsToUse.map(s => ({ id: s.id, name: s.name })),
    };
    articles.unshift(saved);
    writeJSON(articlesPath, articles);

    res.json(saved);
  } catch (err) {
    console.error('AI generation error:', err.message, err.status);
    let errorMsg = `AI generation failed: ${err.message}`;
    const isCodingPlanKey = apiKey.startsWith('sk-sp-');
    if (err.status === 401 || err.message?.includes('401')) {
      if (isCodingPlanKey) {
        errorMsg = 'API Key 验证失败 (401)：您使用的是 Coding Plan 专属 Key（sk-sp-开头），该 Key 仅可用于编程工具，不支持通用 API 调用。请前往 bailian.console.aliyun.com 创建"通用 API Key"（格式为 sk-xxx）。';
      } else {
        errorMsg = 'API Key 验证失败 (401)：请检查 Key 是否正确、是否已启用。前往 Settings 页面点击"测试连接"按钮进行诊断。';
      }
    }
    res.status(500).json({ error: errorMsg });
  }
});

// Batch generate
app.post('/api/generate/batch', async (req, res) => {
  const { keywords = [], category = 'guide', customInstructions = '' } = req.body;
  if (!keywords.length) return res.status(400).json({ error: 'Keywords array is required.' });

  const results = [];
  for (const keyword of keywords.slice(0, 20)) { // max 20 at a time
    try {
      // Reuse single generate endpoint logic internally
      const response = await fetch(`http://localhost:${PORT}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword: keyword.trim(), category, customInstructions }),
      });
      const data = await response.json();
      results.push({ keyword, success: !data.error, data });
    } catch (err) {
      results.push({ keyword, success: false, error: err.message });
    }
  }
  res.json({ total: keywords.length, results });
});

// =====================
// ARTICLES CRUD
// =====================
app.get('/api/articles', (req, res) => {
  const articles = readJSON(articlesPath, []);
  const { status, category } = req.query;
  let filtered = articles;
  if (status) filtered = filtered.filter(a => a.status === status);
  if (category) filtered = filtered.filter(a => a.category === category);
  res.json(filtered);
});

app.get('/api/articles/:id', (req, res) => {
  const articles = readJSON(articlesPath, []);
  const article = articles.find(a => a.id === req.params.id);
  if (!article) return res.status(404).json({ error: 'Article not found' });
  res.json(article);
});

app.put('/api/articles/:id', (req, res) => {
  const articles = readJSON(articlesPath, []);
  const idx = articles.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Article not found' });
  articles[idx] = { ...articles[idx], ...req.body, updatedAt: new Date().toISOString() };
  writeJSON(articlesPath, articles);
  res.json(articles[idx]);
});

app.delete('/api/articles/:id', (req, res) => {
  let articles = readJSON(articlesPath, []);
  articles = articles.filter(a => a.id !== req.params.id);
  writeJSON(articlesPath, articles);
  res.json({ success: true });
});

// =====================
// PUBLISH CHANNELS API
// =====================
app.get('/api/channels', (req, res) => {
  res.json(readJSON(channelsPath, []));
});

app.post('/api/channels', (req, res) => {
  const channels = readJSON(channelsPath, []);
  const ch = {
    id: 'ch-' + Date.now(),
    name: req.body.name || 'New Channel',
    type: req.body.type || 'custom-api',
    icon: req.body.icon || '{}',
    description: req.body.description || '',
    enabled: req.body.enabled !== false,
    builtIn: false,
    config: req.body.config || {},
    createdAt: new Date().toISOString(),
  };
  channels.push(ch);
  writeJSON(channelsPath, channels);
  res.json(ch);
});

app.put('/api/channels/:id', (req, res) => {
  const channels = readJSON(channelsPath, []);
  const idx = channels.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Channel not found' });
  const { id, builtIn, ...updates } = req.body;
  channels[idx] = { ...channels[idx], ...updates, updatedAt: new Date().toISOString() };
  writeJSON(channelsPath, channels);
  res.json(channels[idx]);
});

app.delete('/api/channels/:id', (req, res) => {
  let channels = readJSON(channelsPath, []);
  const ch = channels.find(c => c.id === req.params.id);
  if (ch?.builtIn) return res.status(400).json({ error: 'Cannot delete built-in channels. Disable instead.' });
  channels = channels.filter(c => c.id !== req.params.id);
  writeJSON(channelsPath, channels);
  res.json({ success: true });
});

app.patch('/api/channels/:id/toggle', (req, res) => {
  const channels = readJSON(channelsPath, []);
  const idx = channels.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Channel not found' });
  channels[idx].enabled = !channels[idx].enabled;
  writeJSON(channelsPath, channels);
  res.json(channels[idx]);
});

// =====================
// MULTI-CHANNEL PUBLISHING
// =====================
app.post('/api/publish/:id', async (req, res) => {
  const { channelId } = req.body;
  if (!channelId) return res.status(400).json({ error: 'No publish channel specified.' });

  const channels = readJSON(channelsPath, []);
  const channel = channels.find(c => c.id === channelId);
  if (!channel) return res.status(404).json({ error: 'Channel not found.' });
  if (!channel.enabled) return res.status(400).json({ error: `Channel "${channel.name}" is disabled.` });

  const articles = readJSON(articlesPath, []);
  const idx = articles.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Article not found' });
  const article = articles[idx];
  const htmlContent = markdownToHtml(article.content);

  try {
    let publishResult = {};

    // --- WordPress ---
    if (channel.type === 'wordpress') {
      const { siteUrl, username, appPassword } = channel.config;
      if (!siteUrl || !username || !appPassword) {
        return res.status(400).json({ error: 'WordPress channel not fully configured. Go to Settings > Channels.' });
      }
      const wpApiUrl = `${siteUrl.replace(/\/$/, '')}/wp-json/wp/v2/posts`;
      const auth = Buffer.from(`${username}:${appPassword}`).toString('base64');
      const wpBody = {
        title: article.title,
        content: htmlContent,
        status: req.body.wpStatus || 'draft',
        slug: article.slug,
        excerpt: article.metaDescription,
        meta: { _yoast_wpseo_title: article.title, _yoast_wpseo_metadesc: article.metaDescription },
      };
      const wpRes = await fetch(wpApiUrl, {
        method: article.wpPostId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
        body: JSON.stringify(wpBody),
      });
      if (!wpRes.ok) {
        const err = await wpRes.text();
        return res.status(wpRes.status).json({ error: `WordPress API error: ${err}` });
      }
      const wpData = await wpRes.json();
      publishResult = { wpPostId: wpData.id, wpUrl: wpData.link };
    }

    // --- Custom API ---
    else if (channel.type === 'custom-api') {
      const { endpoint, method, headers, bodyTemplate } = channel.config;
      if (!endpoint) return res.status(400).json({ error: 'Custom API endpoint not configured.' });
      let body = (bodyTemplate || '{}')
        .replace(/\{\{title\}\}/g, article.title || '')
        .replace(/\{\{content\}\}/g, htmlContent.replace(/"/g, '\\"'))
        .replace(/\{\{markdown\}\}/g, (article.content || '').replace(/"/g, '\\"'))
        .replace(/\{\{slug\}\}/g, article.slug || '')
        .replace(/\{\{metaDescription\}\}/g, article.metaDescription || '')
        .replace(/\{\{category\}\}/g, article.category || '')
        .replace(/\{\{tags\}\}/g, JSON.stringify(article.tags || []));
      let parsedHeaders = {};
      try { parsedHeaders = JSON.parse(headers || '{}'); } catch {}
      const apiRes = await fetch(endpoint, {
        method: method || 'POST',
        headers: parsedHeaders,
        body,
      });
      const apiData = await apiRes.text();
      if (!apiRes.ok) return res.status(apiRes.status).json({ error: `API error (${apiRes.status}): ${apiData.substring(0, 300)}` });
      publishResult = { apiResponse: apiData.substring(0, 500) };
    }

    // --- Webhook ---
    else if (channel.type === 'webhook') {
      const { webhookUrl, secret } = channel.config;
      if (!webhookUrl) return res.status(400).json({ error: 'Webhook URL not configured.' });
      const payload = {
        event: 'article.published',
        timestamp: new Date().toISOString(),
        article: { title: article.title, slug: article.slug, category: article.category, metaDescription: article.metaDescription, content: article.content, tags: article.tags, faqs: article.faqs },
      };
      const whHeaders = { 'Content-Type': 'application/json' };
      if (secret) whHeaders['X-Webhook-Secret'] = secret;
      const whRes = await fetch(webhookUrl, { method: 'POST', headers: whHeaders, body: JSON.stringify(payload) });
      publishResult = { webhookStatus: whRes.status };
    }

    // --- HTML Export ---
    else if (channel.type === 'html-export') {
      const outputDir = channel.config.outputDir || './exports';
      if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
      const htmlPage = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${article.title}</title><meta name="description" content="${article.metaDescription}"><style>body{font-family:system-ui,sans-serif;max-width:800px;margin:0 auto;padding:40px 20px;line-height:1.7;color:#333}h1{font-size:2rem}h2{font-size:1.5rem;margin-top:2rem}h3{font-size:1.2rem}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ddd;padding:8px;text-align:left}th{background:#f5f5f5}img{max-width:100%}</style></head><body><article><h1>${article.title}</h1>${htmlContent}</article></body></html>`;
      const filePath = path.join(outputDir, `${article.slug || article.id}.html`);
      fs.writeFileSync(filePath, htmlPage);
      publishResult = { filePath, fileName: path.basename(filePath) };
    }

    // --- Markdown Export ---
    else if (channel.type === 'markdown-export') {
      const outputDir = channel.config.outputDir || './exports';
      if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
      let mdContent = article.content || '';
      if (channel.config.frontmatter !== false) {
        const fm = `---\ntitle: "${article.title}"\nslug: "${article.slug}"\ndescription: "${article.metaDescription}"\ncategory: "${article.category}"\ntags: ${JSON.stringify(article.tags || [])}\ndate: "${new Date().toISOString()}"\n---\n\n`;
        mdContent = fm + mdContent;
      }
      const filePath = path.join(outputDir, `${article.slug || article.id}.md`);
      fs.writeFileSync(filePath, mdContent);
      publishResult = { filePath, fileName: path.basename(filePath) };
    }

    else {
      return res.status(400).json({ error: `Unknown channel type: ${channel.type}` });
    }

    // Update article status
    articles[idx] = {
      ...articles[idx],
      status: 'published',
      publishedAt: new Date().toISOString(),
      publishedTo: [...(articles[idx].publishedTo || []), { channelId: channel.id, channelName: channel.name, ...publishResult, date: new Date().toISOString() }],
      ...publishResult,
    };
    writeJSON(articlesPath, articles);
    res.json({ success: true, channel: channel.name, ...publishResult });

  } catch (err) {
    res.status(500).json({ error: `Publish to ${channel.name} failed: ${err.message}` });
  }
});

// Simple markdown to HTML (basic conversion)
function markdownToHtml(md) {
  if (!md) return '';
  return md
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/^\- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>')
    .replace(/\n\n/g, '</p><p>')
    .replace(/^(?!<[hulo])/gm, '<p>')
    .replace(/$(?![<])/gm, '</p>')
    .replace(/<p><\/p>/g, '')
    .replace(/<p>(<[hulo])/g, '$1')
    .replace(/(<\/[hulo][^>]*>)<\/p>/g, '$1');
}

// =====================
// CALENDAR
// =====================
app.get('/api/calendar', (req, res) => {
  res.json(readJSON(calendarPath, []));
});

app.post('/api/calendar', (req, res) => {
  const calendar = readJSON(calendarPath, []);
  const entry = {
    id: Date.now().toString(),
    ...req.body,
    createdAt: new Date().toISOString(),
  };
  calendar.push(entry);
  writeJSON(calendarPath, calendar);
  res.json(entry);
});

app.put('/api/calendar/:id', (req, res) => {
  const calendar = readJSON(calendarPath, []);
  const idx = calendar.findIndex(e => e.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Entry not found' });
  calendar[idx] = { ...calendar[idx], ...req.body };
  writeJSON(calendarPath, calendar);
  res.json(calendar[idx]);
});

app.delete('/api/calendar/:id', (req, res) => {
  let calendar = readJSON(calendarPath, []);
  calendar = calendar.filter(e => e.id !== req.params.id);
  writeJSON(calendarPath, calendar);
  res.json({ success: true });
});

// =====================
// STATS
// =====================
app.get('/api/stats', (req, res) => {
  const articles = readJSON(articlesPath, []);
  const calendar = readJSON(calendarPath, []);
  const skills = readJSON(skillsPath, []);
  res.json({
    totalArticles: articles.length,
    drafts: articles.filter(a => a.status === 'draft').length,
    published: articles.filter(a => a.status === 'published').length,
    scheduled: calendar.filter(c => c.status === 'scheduled').length,
    byCategory: {
      guide: articles.filter(a => a.category === 'guide').length,
      glossary: articles.filter(a => a.category === 'glossary').length,
      report: articles.filter(a => a.category === 'report').length,
      tutorial: articles.filter(a => a.category === 'tutorial').length,
    },
    totalTokens: articles.reduce((sum, a) => sum + (a.tokens || 0), 0),
    totalSkills: skills.length,
    activeSkills: skills.filter(s => s.enabled).length,
    totalChannels: readJSON(channelsPath, []).length,
    activeChannels: readJSON(channelsPath, []).filter(c => c.enabled).length,
  });
});

// =====================
// START
// =====================
const PORT = process.env.PORT || 3456;
app.listen(PORT, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════╗');
  console.log('  ║   MROPort Blog Writer - Ready!           ║');
  console.log(`  ║   Open: http://localhost:${PORT}             ║`);
  console.log('  ╚══════════════════════════════════════════╝');
  console.log('');
});
