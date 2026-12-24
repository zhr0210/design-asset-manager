const utf8 = new TextEncoder()
function extensionOf(name:string) {
    const dot = name.lastIndexOf('.')
    return dot <= 0 ? '' : name.slice(dot)
}

function truncateUtf8(value: string, maximum: number) {
    let result = '', bytes = 0;
    for (const char of value) { const size = utf8.encode(char).length; if (bytes + size > maximum) break; result += char; bytes += size; }
    return result;
}
/** Flat, Unicode-normalized, receiver-safe names; deterministic case-fold collision suffix. */
export function workZipEntryNames(names: readonly string[]): string[] {
    const used = new Set<string>();
    return names.map(name => {
        const flat = (name.replace(/\\/g, '/').replace(/\/+$/,'').split('/').pop() ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f/:*?"<>|]/g, '-').replace(/[. ]+$/g, '').replace(/^\.+/, '') || '素材';
        const extension = truncateUtf8(extensionOf(flat), 16), rawStem = flat.slice(0, flat.length - extensionOf(flat).length);
        let stem = truncateUtf8(rawStem || '素材', 90);
        if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(stem)) stem = '_' + stem;
        let candidate = stem + extension, counter = 1;
        while (used.has(candidate.toLocaleLowerCase('en-US'))) candidate = stem + ' (' + (++counter) + ')' + extension;
        used.add(candidate.toLocaleLowerCase('en-US'));
        return candidate;
    });
}

export function batchOutputName(original:string, kind:'original'|'ocr-text'|'pdf'|'zip'|'stitch', position:number, extension:string) {
    const [safe]=workZipEntryNames([original])
    const stem=safe.slice(0,safe.length-extensionOf(safe).length)
    const label={original:'原件副本','ocr-text':'识别文字',pdf:'合并文档',zip:'ZIP归档',stitch:'拼接副本'}[kind]
    const prefix=kind==='original'||kind==='ocr-text'?String(position).padStart(2,'0')+' ':''
    return prefix+stem+' '+label+'.'+extension
}
