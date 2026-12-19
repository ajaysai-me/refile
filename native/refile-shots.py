#!/usr/bin/env python3
# Refile's screenshot helper. Chrome starts it (native messaging) with one
# request, {"url": "https://..."}; it runs shot-scraper headlessly and replies
# {"ok": true, "data": "data:image/jpeg;base64,..."} or {"ok": false, "error": "..."}.
# install.sh copies this next to the shot-scraper it installs.
import base64, json, os, struct, subprocess, sys, tempfile

SHOT = os.path.join(os.path.dirname(sys.executable), 'shot-scraper')

# Sites often block browsers that say they're headless; present as everyday Chrome.
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'

# Polled by shot-scraper (--wait-for) until the page is ready; it also removes
# cookie banners and other pop-ups. The rules live in ready.js (shared with the
# extension); install.sh copies it next to this file.
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ready.js')) as f:
    READY = '(() => {\n' + f.read() + '\nreturn refileReady(true).done;\n})()'



def read():
    head = sys.stdin.buffer.read(4)
    if len(head) < 4:
        return None
    return json.loads(sys.stdin.buffer.read(struct.unpack('=I', head)[0]))


def send(obj):
    body = json.dumps(obj).encode()
    sys.stdout.buffer.write(struct.pack('=I', len(body)) + body)
    sys.stdout.buffer.flush()


def shoot(url):
    if not isinstance(url, str) or not url.startswith(('http://', 'https://')):
        return {'ok': False, 'error': 'Only web links can be screenshotted'}
    fd, path = tempfile.mkstemp(suffix='.jpg')
    os.close(fd)
    try:
        # 1280x800 page, saved at half scale: a 640x400 JPEG, the card size.
        run = subprocess.run([SHOT, 'shot', url, '-w', '1280', '-h', '800', '--scale-factor', '0.5',
                              '--quality', '72', '--wait', '500', '--wait-for', READY, '--timeout', '45000',
                              '--user-agent', UA, '--bypass-csp', '--fail', '--silent', '-o', path],
                             capture_output=True, timeout=90)
        # --fail makes error pages (403, 404, 500 ...) fail, so the card keeps the share image instead.
        if run.returncode != 0 or not os.path.getsize(path):
            return {'ok': False, 'error': (run.stderr.decode(errors='replace').strip() or 'shot-scraper failed')[-300:]}
        with open(path, 'rb') as f:
            return {'ok': True, 'data': 'data:image/jpeg;base64,' + base64.b64encode(f.read()).decode()}
    except subprocess.TimeoutExpired:
        return {'ok': False, 'error': 'Timed out'}
    finally:
        os.unlink(path)


msg = read()
if msg is not None:
    send(shoot(msg.get('url')))
