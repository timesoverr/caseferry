"""Optional smoke test. Install Playwright for Python and a compatible browser."""
from pathlib import Path
import json
import os
import tempfile
import xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
url = (root / 'dist/caseferry.html').as_uri()
errors, network = [], []
with sync_playwright() as p, tempfile.TemporaryDirectory() as dest:
    browser = p.chromium.launch(headless=True, channel=os.environ.get('CASEFERRY_CHANNEL') or None)
    context = browser.new_context(locale='en-US', offline=True, accept_downloads=True)
    page = context.new_page()
    page.set_default_timeout(6000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda req: network.append(req.url) if req.url.startswith('http') else None)
    q = page.locator
    page.goto(url)
    expect(q('.big')).to_have_text('3 / 4')
    for width in [320, 375, 414, 768, 810, 1024, 1280, 1440]:
        page.set_viewport_size({'width': width, 'height': 940})
        assert page.evaluate('document.documentElement.scrollWidth') <= width, width
        if os.environ.get('CASEFERRY_CAPTURE') and width in (375, 1440):
            page.screenshot(path=str(root / 'dist' / ('sample-%d.png' % width)), full_page=True)
    q('[data-act=group]').first.click()
    expect(q('.trace')).to_have_count(3)
    q('[data-act=flip]').click()
    expect(q('.trace').first).to_contain_text('02-firefox.xml')
    page.keyboard.press('Escape')
    expect(q('.big')).to_have_text('1 / 4')
    q('.file').first.locator('[data-act=next]').click()
    expect(q('.big')).to_have_text('3 / 4')
    q('#rule').select_option('name')
    expect(q('.big')).to_have_text('4 / 4')
    q('#search').fill('renders')
    expect(q('[data-act=group]')).to_have_count(1)
    q('#search').fill('')
    q('[data-key=inspect]').click()
    expect(q('.single')).to_have_count(5)
    q('#lang').click()
    expect(q('#heading')).to_have_text('测试报告检查')
    if os.environ.get('CASEFERRY_CAPTURE'):
        q('#rule').select_option('class')
        page.screenshot(path=str(root/'dist/sample-zh.png'), full_page=True)
    q('#help').click()
    expect(q('#dialogTitle')).to_contain_text('报告')
    page.keyboard.press('Escape')
    q('#export').click()
    saved = {}
    for kind in ('xml', 'map', 'json', 'md'):
        with page.expect_download() as download:
            q('[data-kind='+kind+']').click()
        f = download.value
        path = Path(dest) / f.suggested_filename
        f.save_as(path)
        saved[kind] = path
    rows = ET.parse(saved['xml']).findall('testcase')
    assert len({row.attrib['name'] for row in rows}) == len(rows) == 18
    assert len(json.loads(saved['map'].read_text('utf-8'))) == 18
    assert len(json.loads(saved['json'].read_text('utf-8'))['cases']) == 18
    assert saved['md'].read_text('utf-8').startswith('## Caseferry')
    page.keyboard.press('Escape')
    q('#picker').set_input_files(saved['xml'])
    expect(q('.big')).to_have_text('0 / 4')
    expect(q('.single')).to_have_count(18)
    q('#picker').set_input_files({'name':'bad.xml','mimeType':'text/xml','buffer':b'<html/>'})
    expect(q('#notice')).to_contain_text('bad.xml')
    expect(q('.big')).to_have_text('0 / 4')
    # Identical basenames from two separate shards.
    def upload(body):
        return {'name':'shard.xml', 'mimeType':'text/xml', 'buffer':(
            '<testsuite><testcase name="&lt;img src=x&gt;">'+body+'</testcase></testsuite>').encode()}
    q('#picker').set_input_files([upload(''),upload('<error/>')])
    expect(q('.big')).to_have_text('1 / 1')
    expect(q('img')).to_have_count(0)
    expect(q('.filename').last).to_have_text('2/shard.xml')
    q('[data-act=reset]').click()
    expect(q('.big')).to_have_text('3 / 4')
    page.set_viewport_size({'width':375, 'height':780})
    q('[data-act=group]').first.click()
    q('[data-act=flip]').click()
    page.keyboard.press('Escape')
    expect(q('.big')).to_have_text('1 / 4')
    assert not network and not errors, (network, errors)
    print('Offline browser passed:', browser.version, '8 widths, 4 exports, 0 HTTP requests')
    browser.close()
