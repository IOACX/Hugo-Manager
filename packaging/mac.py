"""Linux cross-packaging helpers for the pinned Hugo pkg and macOS bundle."""
import gzip
import os
from pathlib import Path
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile
import zlib


def extract(archive, dest):
    with archive.open('rb') as stream:
        magic, header, _, length, _, _ = struct.unpack('>4sHHQQI', stream.read(28))
        if magic != b'xar!':
            raise ValueError('Expected a XAR package')
        toc = ET.fromstring(zlib.decompress(stream.read(length)))
        payload = next(f for f in toc.findall('.//file') if f.findtext('name') == 'Payload')
        stream.seek(header + length + int(payload.findtext('data/offset')))
        with gzip.GzipFile(fileobj=stream) as cpio:
            while True:
                entry = cpio.read(76)
                if not entry.startswith(b'070707'):
                    raise ValueError('Missing Hugo in odc archive')
                name = cpio.read(int(entry[59:65], 8))
                data = cpio.read(int(entry[65:76], 8))
                if name == b'./hugo\0':
                    dest.write_bytes(data)
                    dest.chmod(0o755)
                    return


def bundle(app, dest):
    with zipfile.ZipFile(dest, 'w', zipfile.ZIP_DEFLATED, compresslevel=5) as output:
        for root, dirs, files in os.walk(app):
            for name in dirs + files:
                path = Path(root) / name
                key = path.relative_to(app.parent).as_posix()
                if path.is_symlink():
                    info = zipfile.ZipInfo(key)
                    info.create_system = 3
                    info.external_attr = path.lstat().st_mode << 16
                    output.writestr(info, os.readlink(path).encode())
                else:
                    output.write(path, key)


if __name__ == '__main__':
    action, source, target = sys.argv[1:]
    {'extract': extract, 'zip': bundle}[action](Path(source), Path(target))
