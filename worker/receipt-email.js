// Use the public share artwork only. Guest details and uploaded images stay out of the email markup.
const serif = "Georgia,'Times New Roman',serif";
const sans = "Arial,Helvetica,sans-serif";
const ink = '#19344a';
const gold = '#936c35';
const studio = 'https://www.vowvel.com/';
const support = 'https://wa.me/918281583882';

function escape(value) {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
}

function dateLabel(seconds) {
  return seconds ? new Date(seconds * 1000).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric'
  }) : '';
}

function row(label, value) {
  return `<tr>
    <td valign="top" width="34%" style="padding:9px 0;border-top:1px solid #e5dece;font:13px/20px ${sans};color:#68665f">${label}</td>
    <td align="right" style="padding:9px 0;border-top:1px solid #e5dece;font:13px/20px ${sans};color:${ink};overflow-wrap:anywhere;word-break:break-word">${escape(value)}</td>
  </tr>`;
}

export function receiptEmail(invitationUrl, config, payment) {
  const url = new URL(invitationUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid guest URL');
  const link = escape(invitationUrl);
  const names = [config.couple?.groom, config.couple?.bride].filter(Boolean).join(' & ');
  const amount = new Intl.NumberFormat('en-IN', {style:'currency', currency:payment.currency || 'INR'}).format(payment.amountPaise / 100);
  const months = payment.validityMonths === 12 ? 12 : 6;
  const published = dateLabel(payment.publishedAt);
  const until = dateLabel(payment.includedUntil);
  const image = payment.hasShareImage ? new URL('/og/' + url.hostname.split('.')[0] + '.png', url).href : '';
  const coverage = `${months} months of unlimited editing and guaranteed hosting${until ? ' through ' + until : ' from publication'}`;
  const policy = 'Your guest link stays the same when you edit. After the included period, hosting is no longer guaranteed.';
  const preheader = `Your guest link${names ? ' for ' + names : ''} and your ${amount} payment receipt.`;
  const text = [
    'Your invitation is live' + (names ? ' — ' + names : ''),
    'Thank you for choosing Vowvel. Share this link with your guests:',
    invitationUrl, '', 'Payment receipt', 'Amount paid: ' + amount,
    ...(published ? ['Published: ' + published] : []),
    'Payment ID: ' + (payment.paymentId || 'Recorded'), 'Order ID: ' + (payment.orderId || 'Recorded'),
    '', 'Your purchase includes ' + coverage + '.', policy,
    'To edit, sign in with this email address at ' + studio,
    'WhatsApp support: +91 82815 83882', 'Policies: ' + studio + 'legal'
  ].join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your Vowvel invitation is live</title>
<style>
@media only screen and (max-width:520px) {
  .outer{padding:0!important}.inset{padding-left:20px!important;padding-right:20px!important}
  .title{font-size:32px!important;line-height:38px!important}.card{padding-left:14px!important;padding-right:14px!important}
  .pay{font-size:21px!important}.action{display:block!important}
}
</style></head>
<body style="margin:0;padding:0;background:#f2efe8">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${escape(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f2efe8"><tr>
<td class="outer" align="center" style="padding:30px 10px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#fffdf8" style="max-width:600px;border:1px solid #ded6c6;border-top:3px solid #ae8951;color:${ink};text-align:center">
<tr><td class="inset" style="padding:26px 40px 0">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
    <td width="33%"><div style="height:1px;background:#d9c8a9;font-size:1px;line-height:1px">&nbsp;</div></td>
    <td align="center" style="font:30px/36px ${serif};letter-spacing:-1.5px;color:${ink};padding:0 10px">Vowvel</td>
    <td width="33%"><div style="height:1px;background:#d9c8a9;font-size:1px;line-height:1px">&nbsp;</div></td>
  </tr></table>
  <h1 class="title" style="font:normal 40px/48px ${serif};letter-spacing:-1.4px;margin:24px 0 8px;color:${ink}">Your invitation is <em style="color:${gold}">live.</em></h1>
  <p style="font:15px/23px ${sans};color:#565956;margin:0 0 22px">Open it for a first look, then share it with your guests.</p>
</td></tr>
<tr><td class="card" align="center" style="padding:0 32px">
  ${image ? `<a href="${link}" style="color:${ink};text-decoration:none"><img src="${escape(image)}" width="534" alt="${escape(names || 'Your invitation')}" style="display:block;width:100%;max-width:534px;height:auto;border:0;font:italic 25px/42px ${serif};color:${ink}"></a>` :
    `<p style="margin:0;color:${gold};font:italic 28px/36px ${serif};overflow-wrap:anywhere">${escape(names)}</p>`}
</td></tr>
<tr><td class="inset" align="center" style="padding:24px 40px 29px">
  <table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="${ink}" align="center" style="border-radius:4px;mso-padding-alt:15px 36px">
    <a class="action" href="${link}" style="display:inline-block;padding:15px 36px;color:#fffaf0;text-decoration:none;font:16px/20px ${serif};letter-spacing:.3px">Open invitation &nbsp; &#8599;</a>
  </td></tr></table>
  <p style="font:bold 10px/16px ${sans};letter-spacing:2px;color:${gold};margin:23px 0 4px">COPY &amp; SHARE</p>
  <a href="${link}" style="color:${ink};font:15px/23px ${sans};text-decoration:underline;word-break:break-all">${link}</a>
</td></tr>
<tr><td class="inset" bgcolor="#f7f4ed" style="padding:23px 40px;border-top:1px solid #e2d9c7;border-bottom:1px solid #e2d9c7;text-align:left">
  <table width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">
    <tr><th class="pay" colspan="2" align="left" style="padding:0 0 15px;font:normal 25px/30px ${serif};color:${ink}">Payment receipt</th>
    <td class="pay" align="right" style="padding:0 0 15px;font:25px/30px ${serif};color:${ink}">${escape(amount)}</td></tr>
  </table>
  <table width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">
    ${published ? row('Published', published) : ''}
    ${row('Plan', months + ' months · One-time payment')}
    ${row('Payment ID', payment.paymentId || 'Recorded')}
    ${row('Order ID', payment.orderId || 'Recorded')}
  </table>
</td></tr>
<tr><td class="inset" style="padding:24px 40px 26px;color:#595d5d">
  <p style="font:15px/23px ${sans};margin:0 0 10px"><a style="color:${ink}" href="${studio}">Sign in to Vowvel</a> with this email address to make edits.</p>
  <p style="font:13px/20px ${sans};margin:0">Your plan includes ${escape(coverage)}. ${policy}</p>
  <p style="font:italic 19px/26px ${serif};color:${gold};margin:22px 0 0">Thank you for choosing Vowvel.</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
<p style="font:12px/20px ${sans};color:#65625a;margin:16px 0"><a href="${support}" style="color:#59564e">WhatsApp support</a> &nbsp; &middot; &nbsp; <a href="${studio}legal" style="color:#59564e">Policies</a></p>
</td></tr></table></body></html>`;
  return {subject:'Your Vowvel invitation is live',text,html};
}
