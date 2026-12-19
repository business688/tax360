// Privacy Policy page for shdadvisory.com.
// Runs on the routes  shdadvisory.com/privacy*  and  www.shdadvisory.com/privacy*  so the
// main site Worker and its files are not touched. Anything else under /privacy* is passed
// through to the site unchanged.

const CSS = `
:root{--ink:#14333F;--ink-2:#183B47;--ink-3:#1F4F5F;--paper:#F6F8F9;--paper-2:#E6EDEF;
--ivory:#EEF3F4;--brass:#3C88A2;--brass-2:#5AA7BE;--brass-deep:#2E6B80;--slate:#5C6B78;
--slate-2:#93A2AD;--line-d:rgba(184,220,229,.18);--line-l:rgba(20,51,63,.12);--r:14px;
--maxw:760px;--serif:"Fraunces",Georgia,serif;--sans:"Archivo",system-ui,sans-serif;
--mono:"Spline Sans Mono",ui-monospace,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);line-height:1.65;font-size:17px}
a{color:var(--brass-deep)}
.wrap{max-width:var(--maxw);margin:0 auto;padding:0 20px}
.topbar{background:var(--ink);padding:14px 0}
.topbar .wrap{display:flex;justify-content:space-between;align-items:center}
.topbar a{color:var(--ivory);text-decoration:none;font-family:var(--mono);font-size:12px;letter-spacing:.14em;text-transform:uppercase}
.topbar a:hover{color:var(--brass-2)}
.idxhead{background:linear-gradient(170deg,var(--ink) 0%,var(--ink-2) 100%);color:var(--ivory);padding:50px 0 42px;border-bottom:4px solid var(--brass)}
.idxhead .eyebrow{font-family:var(--mono);font-size:11.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--brass-2)}
.idxhead h1{font-family:var(--serif);font-weight:600;font-size:clamp(30px,5vw,42px);margin:10px 0 8px}
.idxhead p{color:var(--slate-2);margin:0;max-width:560px}
article{padding:40px 0 10px}
article p{margin:0 0 16px;color:#243b45}
article h2{font-family:var(--serif);font-weight:600;font-size:24px;line-height:1.3;margin:34px 0 12px;color:var(--ink)}
article ul{margin:0 0 16px;padding-left:22px;color:#243b45}
article li{margin:0 0 10px}
article address{font-style:normal;color:#243b45;line-height:1.8}
footer{padding:26px 0 40px;color:var(--slate);font-size:13px}
footer .fine{border-top:1px solid var(--line-l);padding-top:16px}
footer .links{margin-bottom:10px}
footer .links a{margin-right:18px;font-family:var(--mono);font-size:12px;letter-spacing:.1em;text-transform:uppercase;text-decoration:none}
footer .links a:hover{text-decoration:underline}
`;

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Privacy Policy | SHD Advisory</title>
<meta name="robots" content="index,follow">
<meta name="description" content="How SHD Advisory collects, uses and protects information from shdadvisory.com, our client portal, booking pages and TAX360 channels." />
<link rel="canonical" href="https://www.shdadvisory.com/privacypolicy" />
<meta property="og:title" content="Privacy Policy | SHD Advisory" />
<meta property="og:type" content="website" />
<meta property="og:url" content="https://www.shdadvisory.com/privacypolicy" />
<meta property="og:site_name" content="SHD Advisory" />
<link rel="icon" href="/favicon.ico">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Archivo:wght@400;500;600;700&family=Spline+Sans+Mono:wght@400;500;600&display=swap">
<style>${CSS}</style>
</head>
<body>
<div class="topbar"><div class="wrap"><a href="/">&larr; SHD Advisory</a><a href="/insights/">TAX360 Insights</a></div></div>
<div class="idxhead"><div class="wrap">
  <span class="eyebrow">SHD Advisory &middot; Legal</span>
  <h1>Privacy Policy</h1>
  <p>Effective date: December 11, 2026</p>
</div></div>
<div class="wrap">
<article>
<p>SHD Advisory LLC (legal name Shenandoah Advisory LLC, doing business as SHD Advisory; &ldquo;SHD Advisory,&rdquo; &ldquo;we,&rdquo; &ldquo;us&rdquo;) respects your privacy. This policy explains what information we collect through shdadvisory.com, our client portal, our booking pages and our TAX360 social media channels, how we use it, and the choices you have.</p>

<h2>Information we collect</h2>
<ul>
<li><strong>Information you give us.</strong> Your name, email address, phone number, business name and the details you share when you contact us, book a meeting, subscribe to updates or become a client.</li>
<li><strong>Client tax and financial information.</strong> If you engage us, the tax returns, financial records and other documents you provide through our secure client portal.</li>
<li><strong>Information from our social media channels.</strong> When you interact with our Facebook Page or Telegram channel, the platform may share with us public profile information and the content of your comments or messages, under that platform&rsquo;s own privacy policy.</li>
<li><strong>Technical information.</strong> Our website and service providers may automatically record basic technical data such as IP address, browser type and pages visited, for security and performance.</li>
</ul>

<h2>How we use information</h2>
<ul>
<li>To respond to inquiries, schedule meetings and provide our advisory and tax services.</li>
<li>To communicate with clients about their engagements, deadlines and planning opportunities.</li>
<li>To publish educational TAX360 content on our own Facebook Page and Telegram channel. Our TAX360 publishing tools access only the pages and channels we manage, and only to post and read our own content.</li>
<li>To keep our website and systems secure and working properly.</li>
<li>To meet legal, regulatory and professional obligations.</li>
</ul>

<h2>Tax return information</h2>
<p>We handle tax return information in accordance with Internal Revenue Code section 7216 and its regulations. We do not use or disclose your tax return information for any purpose other than preparing your return unless you give us your written consent. We do not use service providers or staff located outside the United States.</p>

<h2>How we share information</h2>
<p>We do not sell or rent personal information. We share it only:</p>
<ul>
<li>With service providers that help us operate our business (for example, our client portal, tax software, customer relationship management, email, scheduling and website hosting providers), who may use it only to provide services to us.</li>
<li>When required by law, regulation, legal process or a government authority, including the IRS.</li>
<li>With your consent or at your direction.</li>
</ul>

<h2>Data retention</h2>
<p>We keep information for as long as needed to provide our services and to meet legal, tax and professional record-keeping requirements, then delete or de-identify it.</p>

<h2>Security</h2>
<p>We use reasonable administrative, technical and physical safeguards, including encrypted client portal delivery, to protect your information. No method of transmission or storage is completely secure.</p>

<h2>Your choices and rights</h2>
<p>You may ask us to access, correct or delete personal information we hold about you, or to stop sending you marketing messages. Some information must be kept to meet legal or professional obligations. To make a request, contact us using the details below.</p>

<h2>Data deletion requests</h2>
<p>To request deletion of any data we have obtained through Facebook or our other social media channels, email <a href="mailto:business@shdadvisory.com?subject=Data%20deletion%20request">business@shdadvisory.com</a> with the subject &ldquo;Data deletion request&rdquo; and the name or account you used. We will confirm and complete the request within 30 days.</p>

<h2>Children&rsquo;s privacy</h2>
<p>Our services are not directed to children under 13, and we do not knowingly collect their personal information.</p>

<h2>Changes to this policy</h2>
<p>We may update this policy from time to time. The effective date above shows when it was last changed.</p>

<h2>Contact us</h2>
<address>
SHD Advisory LLC<br>
6901 Professional Pkwy E, Suite 200<br>
Lakewood Ranch, FL 34240<br>
Email: <a href="mailto:business@shdadvisory.com">business@shdadvisory.com</a><br>
Phone: <a href="tel:+19413891888">941-389-1888</a>
</address>
</article>
<footer>
  <div class="links"><a href="/">Home</a><a href="/insights/">TAX360 Insights</a><a href="/privacypolicy">Privacy Policy</a></div>
  <div class="fine">&copy; 2026 SHD Advisory LLC. All rights reserved.</div>
</footer>
</div>
</body>
</html>
`;

const REDIRECTS = new Set(['/privacy', '/privacy/', '/privacy-policy', '/privacy-policy/', '/privacypolicy/', '/privacypolicy/index.html']);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.toLowerCase();
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (read && REDIRECTS.has(path)) return Response.redirect(url.origin + '/privacypolicy', 301);
    if (read && path === '/privacypolicy') {
      return new Response(request.method === 'HEAD' ? null : PAGE, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' },
      });
    }
    return fetch(request);     // not ours: let the site answer
  },
};
