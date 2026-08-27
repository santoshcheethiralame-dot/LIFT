/**
 * A webhook receiver, for when the keys arrive.
 *
 * Verifies against the raw bytes before the body is anything but a buffer,
 * maps the decline reason through Razorpay's own taxonomy, and prints what it
 * read. It refuses unsigned requests and it refuses reasons it cannot read,
 * which are the two ways this endpoint could quietly start lying.
 *
 *   RAZORPAY_WEBHOOK_SECRET=... npm run webhook
 *   then point a Razorpay test-mode webhook at it
 */
import { createServer } from 'node:http';
import { readPaymentFailed, verifyWebhookSignature, SIGNATURE_HEADER } from '../lib/razorpay.js';

const secret = process.env['RAZORPAY_WEBHOOK_SECRET'] ?? '';
const port = Number(process.env['PORT'] ?? 4243);

if (!secret) {
  console.error('RAZORPAY_WEBHOOK_SECRET is not set. Refusing to start:');
  console.error('an endpoint that skips verification is an endpoint anyone can post to.');
  process.exit(1);
}

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const signature = String(req.headers[SIGNATURE_HEADER] ?? '');

    if (!verifyWebhookSignature(raw, signature, secret)) {
      console.log('refused: signature did not verify');
      res.writeHead(400).end('bad signature');
      return;
    }

    const body = JSON.parse(raw.toString('utf8')) as { event?: string };
    if (body.event !== 'payment.failed') {
      console.log('ignored: ' + body.event);
      res.writeHead(200).end('ok');
      return;
    }

    const read = readPaymentFailed(body as never);
    if (!read) {
      console.log('payment.failed with no payment entity on it');
    } else if (read.mapped.known) {
      console.log(
        read.paymentId + '  ' + (read.amountPaise / 100).toFixed(2) +
        '  -> ' + read.mapped.code + '  (' + read.mapped.note + ')',
      );
    } else {
      console.log(
        read.paymentId + '  EXCEPTION: cannot read "' + read.mapped.reason +
        '" - ' + read.mapped.note,
      );
    }
    res.writeHead(200).end('ok');
  });
}).listen(port, () => console.log('listening for Razorpay webhooks on :' + port));
