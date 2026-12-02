#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <objbase.h>
#include <shlwapi.h>
#include <thumbcache.h>
#include <propsys.h>
#include <wincodec.h>
#include <zlib.h>

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

// {6E2A5C4D-9B31-4E8A-A42D-87C10B9E4F21}
static const CLSID CLSID_BookOSEpubThumb = {
    0x6e2a5c4d, 0x9b31, 0x4e8a, {0xa4, 0x2d, 0x87, 0xc1, 0x0b, 0x9e, 0x4f, 0x21}
};

// {E357FCCD-A995-4576-B01F-234630154E96}
static const IID kIID_IThumbnailProvider = {
    0xe357fccd, 0xa995, 0x4576, {0xb0, 0x1f, 0x23, 0x46, 0x30, 0x15, 0x4e, 0x96}
};

// {B824B49D-22AC-4161-AC8A-9916E8FA3F7F}
static const IID kIID_IInitializeWithStream = {
    0xb824b49d, 0x22ac, 0x4161, {0xac, 0x8a, 0x99, 0x16, 0xe8, 0xfa, 0x3f, 0x7f}
};

static long g_cDllRef = 0;

namespace {

inline uint16_t ReadU16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8);
}

inline uint32_t ReadU32(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) |
           (static_cast<uint32_t>(p[3]) << 24);
}

std::string ToLowerAscii(std::string s) {
    for (char& ch : s) {
        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return s;
}

std::string UrlDecode(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '%' && i + 2 < s.size()) {
            auto hexVal = [](char c) -> int {
                if (c >= '0' && c <= '9') return c - '0';
                if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
                if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
                return -1;
            };
            int hi = hexVal(s[i + 1]);
            int lo = hexVal(s[i + 2]);
            if (hi >= 0 && lo >= 0) {
                out.push_back(static_cast<char>((hi << 4) | lo));
                i += 2;
                continue;
            }
        }
        out.push_back(s[i]);
    }
    return out;
}

std::string NormalizeZipPath(std::string p) {
    for (char& ch : p) {
        if (ch == '\\') ch = '/';
    }
    size_t qpos = p.find_first_of("?#");
    if (qpos != std::string::npos) p.resize(qpos);
    p = UrlDecode(p);

    std::vector<std::string> parts;
    size_t i = 0;
    while (i < p.size()) {
        while (i < p.size() && p[i] == '/') ++i;
        if (i >= p.size()) break;
        size_t j = p.find('/', i);
        if (j == std::string::npos) j = p.size();
        std::string seg = p.substr(i, j - i);
        if (seg == "..") {
            if (!parts.empty()) parts.pop_back();
        } else if (seg != "." && !seg.empty()) {
            parts.push_back(seg);
        }
        i = j + 1;
    }
    std::string res;
    for (size_t k = 0; k < parts.size(); ++k) {
        if (k > 0) res.push_back('/');
        res += parts[k];
    }
    return res;
}

std::string ResolveRelativePath(const std::string& baseFile, const std::string& rel) {
    std::string cleanRel = NormalizeZipPath(rel);
    if (rel.empty()) return cleanRel;
    if (!rel.empty() && rel[0] == '/') return cleanRel;
    size_t slash = baseFile.rfind('/');
    if (slash == std::string::npos) return cleanRel;
    return NormalizeZipPath(baseFile.substr(0, slash + 1) + rel);
}

struct ZipEntry {
    std::string name;
    std::string lowerName;
    uint16_t method = 0;
    uint32_t compSize = 0;
    uint32_t uncompSize = 0;
    uint32_t localHeaderOffset = 0;
};

bool ParseZipEntries(const std::vector<uint8_t>& buf, std::vector<ZipEntry>& entries) {
    entries.clear();
    if (buf.size() < 22) return false;
    size_t minOffset = buf.size() > 65557 ? buf.size() - 65557 : 0;
    size_t eocdPos = std::string::npos;
    for (size_t i = buf.size() - 22;; --i) {
        if (ReadU32(&buf[i]) == 0x06054b50u) {
            uint16_t commentLen = ReadU16(&buf[i + 20]);
            if (i + 22 + commentLen <= buf.size()) {
                eocdPos = i;
                break;
            }
        }
        if (i == minOffset) break;
    }
    if (eocdPos == std::string::npos) return false;

    uint16_t totalEntries = ReadU16(&buf[eocdPos + 10]);
    uint32_t cdOffset = ReadU32(&buf[eocdPos + 16]);
    if (cdOffset >= buf.size()) return false;

    size_t pos = cdOffset;
    entries.reserve(totalEntries);
    for (uint16_t idx = 0; idx < totalEntries && pos + 46 <= buf.size(); ++idx) {
        if (ReadU32(&buf[pos]) != 0x02014b50u) break;
        ZipEntry e;
        e.method = ReadU16(&buf[pos + 10]);
        e.compSize = ReadU32(&buf[pos + 20]);
        e.uncompSize = ReadU32(&buf[pos + 24]);
        uint16_t nameLen = ReadU16(&buf[pos + 28]);
        uint16_t extraLen = ReadU16(&buf[pos + 30]);
        uint16_t commentLen = ReadU16(&buf[pos + 32]);
        e.localHeaderOffset = ReadU32(&buf[pos + 42]);
        if (pos + 46 + nameLen > buf.size()) break;
        e.name.assign(reinterpret_cast<const char*>(&buf[pos + 46]), nameLen);
        e.name = NormalizeZipPath(e.name);
        e.lowerName = ToLowerAscii(e.name);
        entries.push_back(std::move(e));
        pos += 46 + nameLen + extraLen + commentLen;
    }
    return !entries.empty();
}

const ZipEntry* FindZipEntry(const std::vector<ZipEntry>& entries, const std::string& targetPath) {
    std::string norm = NormalizeZipPath(targetPath);
    for (const auto& e : entries) {
        if (e.name == norm) return &e;
    }
    std::string lower = ToLowerAscii(norm);
    for (const auto& e : entries) {
        if (e.lowerName == lower) return &e;
    }
    return nullptr;
}

bool ExtractZipEntry(const std::vector<uint8_t>& buf, const ZipEntry& e, std::vector<uint8_t>& out, size_t maxOutBytes) {
    out.clear();
    if (static_cast<size_t>(e.localHeaderOffset) + 30 > buf.size()) return false;
    const uint8_t* lh = &buf[e.localHeaderOffset];
    if (ReadU32(lh) != 0x04034b50u) return false;
    uint16_t nameLen = ReadU16(lh + 26);
    uint16_t extraLen = ReadU16(lh + 28);
    size_t dataOffset = static_cast<size_t>(e.localHeaderOffset) + 30 + nameLen + extraLen;
    if (dataOffset > buf.size() || dataOffset + e.compSize > buf.size()) return false;
    if (e.uncompSize > maxOutBytes) return false;

    if (e.method == 0) {
        out.assign(buf.begin() + dataOffset, buf.begin() + dataOffset + e.compSize);
        return true;
    }
    if (e.method != 8) return false;

    z_stream zs{};
    if (inflateInit2(&zs, -MAX_WBITS) != Z_OK) return false;

    zs.next_in = const_cast<Bytef*>(reinterpret_cast<const Bytef*>(&buf[dataOffset]));
    zs.avail_in = static_cast<uInt>(e.compSize);

    size_t est = e.uncompSize > 0 ? e.uncompSize : (std::min<size_t>(maxOutBytes, e.compSize * 4 + 256));
    out.resize(est);
    size_t totalWritten = 0;

    int rc = Z_OK;
    while (rc != Z_STREAM_END) {
        if (totalWritten == out.size()) {
            if (out.size() >= maxOutBytes) {
                inflateEnd(&zs);
                out.clear();
                return false;
            }
            out.resize(std::min(maxOutBytes, out.size() * 2 + 4096));
        }
        zs.next_out = reinterpret_cast<Bytef*>(&out[totalWritten]);
        zs.avail_out = static_cast<uInt>(out.size() - totalWritten);
        rc = inflate(&zs, Z_NO_FLUSH);
        totalWritten = out.size() - zs.avail_out;
        if (rc != Z_OK && rc != Z_STREAM_END) {
            inflateEnd(&zs);
            out.clear();
            return false;
        }
    }
    inflateEnd(&zs);
    out.resize(totalWritten);
    return true;
}

std::string GetXmlAttr(const std::string& tag, const std::string& attrName) {
    std::string lowTag = ToLowerAscii(tag);
    std::string lowAttr = ToLowerAscii(attrName);
    size_t pos = 0;
    while (pos < lowTag.size()) {
        size_t found = lowTag.find(lowAttr, pos);
        if (found == std::string::npos) return "";
        if (found > 0 && !std::isspace(static_cast<unsigned char>(lowTag[found - 1]))) {
            pos = found + lowAttr.size();
            continue;
        }
        size_t eq = found + lowAttr.size();
        while (eq < lowTag.size() && std::isspace(static_cast<unsigned char>(lowTag[eq]))) ++eq;
        if (eq >= lowTag.size() || lowTag[eq] != '=') {
            pos = found + lowAttr.size();
            continue;
        }
        ++eq;
        while (eq < lowTag.size() && std::isspace(static_cast<unsigned char>(lowTag[eq]))) ++eq;
        if (eq >= lowTag.size()) return "";
        char quote = lowTag[eq];
        if (quote != '"' && quote != '\'') {
            pos = eq;
            continue;
        }
        size_t endq = tag.find(quote, eq + 1);
        if (endq == std::string::npos) return "";
        return tag.substr(eq + 1, endq - (eq + 1));
    }
    return "";
}

bool HasImageExtension(const std::string& lowerPath) {
    auto endsWith = [&](const char* ext) {
        size_t n = std::strlen(ext);
        return lowerPath.size() >= n && lowerPath.compare(lowerPath.size() - n, n, ext) == 0;
    };
    return endsWith(".jpg") || endsWith(".jpeg") || endsWith(".png") || endsWith(".webp") || endsWith(".gif") || endsWith(".bmp");
}

struct OpfItem {
    std::string id;
    std::string href;
    std::string mediaType;
    std::string properties;
};

bool FindEpubCover(const std::vector<uint8_t>& zipBuf, std::vector<uint8_t>& coverBytes) {
    std::vector<ZipEntry> entries;
    if (!ParseZipEntries(zipBuf, entries)) return false;

    std::string opfPath;
    if (const ZipEntry* cxmlEntry = FindZipEntry(entries, "META-INF/container.xml")) {
        std::vector<uint8_t> cxmlBytes;
        if (ExtractZipEntry(zipBuf, *cxmlEntry, cxmlBytes, 2 * 1024 * 1024)) {
            std::string cxml(reinterpret_cast<const char*>(cxmlBytes.data()), cxmlBytes.size());
            size_t pos = 0;
            while ((pos = cxml.find('<', pos)) != std::string::npos) {
                size_t end = cxml.find('>', pos);
                if (end == std::string::npos) break;
                std::string tag = cxml.substr(pos, end - pos + 1);
                if (ToLowerAscii(tag).find("rootfile") != std::string::npos) {
                    std::string fp = GetXmlAttr(tag, "full-path");
                    if (!fp.empty()) {
                        opfPath = NormalizeZipPath(fp);
                        break;
                    }
                }
                pos = end + 1;
            }
        }
    }

    if (opfPath.empty()) {
        for (const auto& e : entries) {
            if (e.lowerName.size() > 4 && e.lowerName.compare(e.lowerName.size() - 4, 4, ".opf") == 0) {
                opfPath = e.name;
                break;
            }
        }
    }

    auto tryExtractPath = [&](const std::string& path) -> bool {
        if (path.empty()) return false;
        const ZipEntry* entry = FindZipEntry(entries, path);
        if (!entry) return false;
        return ExtractZipEntry(zipBuf, *entry, coverBytes, 24 * 1024 * 1024);
    };

    if (!opfPath.empty()) {
        if (const ZipEntry* opfEntry = FindZipEntry(entries, opfPath)) {
            std::vector<uint8_t> opfBytes;
            if (ExtractZipEntry(zipBuf, *opfEntry, opfBytes, 8 * 1024 * 1024)) {
                std::string opf(reinterpret_cast<const char*>(opfBytes.data()), opfBytes.size());
                std::vector<OpfItem> items;
                std::string metaCoverId;
                std::string refCoverHref;

                size_t pos = 0;
                while ((pos = opf.find('<', pos)) != std::string::npos) {
                    size_t end = opf.find('>', pos);
                    if (end == std::string::npos) break;
                    std::string tag = opf.substr(pos, end - pos + 1);
                    std::string lowTag = ToLowerAscii(tag);
                    if (lowTag.rfind("<item", 0) == 0 && (lowTag.size() == 5 || std::isspace(static_cast<unsigned char>(lowTag[5])))) {
                        OpfItem it;
                        it.id = GetXmlAttr(tag, "id");
                        it.href = GetXmlAttr(tag, "href");
                        it.mediaType = ToLowerAscii(GetXmlAttr(tag, "media-type"));
                        it.properties = ToLowerAscii(GetXmlAttr(tag, "properties"));
                        if (!it.href.empty()) items.push_back(std::move(it));
                    } else if (lowTag.rfind("<meta", 0) == 0) {
                        if (ToLowerAscii(GetXmlAttr(tag, "name")) == "cover") {
                            std::string c = GetXmlAttr(tag, "content");
                            if (!c.empty()) metaCoverId = c;
                        }
                    } else if (lowTag.rfind("<reference", 0) == 0) {
                        if (ToLowerAscii(GetXmlAttr(tag, "type")) == "cover" && refCoverHref.empty()) {
                            refCoverHref = GetXmlAttr(tag, "href");
                        }
                    }
                    pos = end + 1;
                }

                // 1. EPUB 3 properties="cover-image"
                for (const auto& it : items) {
                    if (it.properties.find("cover-image") != std::string::npos) {
                        if (tryExtractPath(ResolveRelativePath(opfPath, it.href))) return true;
                    }
                }

                // 2. EPUB 2 <meta name="cover" content="id">
                if (!metaCoverId.empty()) {
                    for (const auto& it : items) {
                        if (it.id == metaCoverId) {
                            if (tryExtractPath(ResolveRelativePath(opfPath, it.href))) return true;
                        }
                    }
                    if (HasImageExtension(ToLowerAscii(metaCoverId))) {
                        if (tryExtractPath(ResolveRelativePath(opfPath, metaCoverId))) return true;
                    }
                }

                // 3. Manifest image item whose id or href hints cover/capa
                for (const auto& it : items) {
                    if (it.mediaType.rfind("image/", 0) == 0) {
                        std::string lowId = ToLowerAscii(it.id);
                        std::string lowHref = ToLowerAscii(it.href);
                        if (lowId.find("cover") != std::string::npos || lowId.find("capa") != std::string::npos ||
                            lowHref.find("cover") != std::string::npos || lowHref.find("capa") != std::string::npos) {
                            if (tryExtractPath(ResolveRelativePath(opfPath, it.href))) return true;
                        }
                    }
                }

                // 4. <reference type="cover" href="...xhtml"> -> first <img src> or <image href>
                if (!refCoverHref.empty()) {
                    std::string xhtmlPath = ResolveRelativePath(opfPath, refCoverHref);
                    if (const ZipEntry* xEntry = FindZipEntry(entries, xhtmlPath)) {
                        std::vector<uint8_t> xBytes;
                        if (ExtractZipEntry(zipBuf, *xEntry, xBytes, 2 * 1024 * 1024)) {
                            std::string xhtml(reinterpret_cast<const char*>(xBytes.data()), xBytes.size());
                            size_t xp = 0;
                            while ((xp = xhtml.find('<', xp)) != std::string::npos) {
                                size_t xe = xhtml.find('>', xp);
                                if (xe == std::string::npos) break;
                                std::string xtag = xhtml.substr(xp, xe - xp + 1);
                                std::string lowX = ToLowerAscii(xtag);
                                if (lowX.rfind("<img", 0) == 0 || lowX.rfind("<image", 0) == 0) {
                                    std::string src = GetXmlAttr(xtag, "src");
                                    if (src.empty()) src = GetXmlAttr(xtag, "xlink:href");
                                    if (src.empty()) src = GetXmlAttr(xtag, "href");
                                    if (!src.empty() && tryExtractPath(ResolveRelativePath(xhtmlPath, src))) return true;
                                }
                                xp = xe + 1;
                            }
                        }
                    }
                }
            }
        }
    }

    // 5. Fallback: any image entry in zip matching cover/capa
    for (const auto& e : entries) {
        if (HasImageExtension(e.lowerName) &&
            (e.lowerName.find("cover") != std::string::npos || e.lowerName.find("capa") != std::string::npos)) {
            if (ExtractZipEntry(zipBuf, e, coverBytes, 24 * 1024 * 1024)) return true;
        }
    }
    return false;
}

HRESULT RenderCoverToBitmap(const std::vector<uint8_t>& imgBytes, UINT maxCx, HBITMAP* phbmp, WTS_ALPHATYPE* pdwAlpha) {
    if (imgBytes.empty() || !phbmp || !pdwAlpha || maxCx == 0) return E_INVALIDARG;

    IWICImagingFactory* factory = nullptr;
    HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
    if (FAILED(hr) || !factory) return FAILED(hr) ? hr : E_FAIL;

    IWICStream* wicStream = nullptr;
    IWICBitmapDecoder* decoder = nullptr;
    IWICBitmapFrameDecode* frame = nullptr;
    IWICBitmapScaler* scaler = nullptr;
    IWICFormatConverter* converter = nullptr;
    HBITMAP hbmp = nullptr;

    do {
        hr = factory->CreateStream(&wicStream);
        if (FAILED(hr)) break;
        hr = wicStream->InitializeFromMemory(const_cast<BYTE*>(imgBytes.data()), static_cast<DWORD>(imgBytes.size()));
        if (FAILED(hr)) break;
        hr = factory->CreateDecoderFromStream(wicStream, nullptr, WICDecodeMetadataCacheOnDemand, &decoder);
        if (FAILED(hr)) break;
        hr = decoder->GetFrame(0, &frame);
        if (FAILED(hr)) break;

        UINT origW = 0, origH = 0;
        hr = frame->GetSize(&origW, &origH);
        if (FAILED(hr) || origW == 0 || origH == 0) {
            hr = E_FAIL;
            break;
        }

        UINT targetW = origW;
        UINT targetH = origH;
        if (origW > maxCx || origH > maxCx) {
            if (origW >= origH) {
                targetW = maxCx;
                targetH = std::max<UINT>(1, static_cast<UINT>((static_cast<uint64_t>(origH) * maxCx) / origW));
            } else {
                targetH = maxCx;
                targetW = std::max<UINT>(1, static_cast<UINT>((static_cast<uint64_t>(origW) * maxCx) / origH));
            }
        }

        IWICBitmapSource* sourceToConvert = frame;
        if (targetW != origW || targetH != origH) {
            hr = factory->CreateBitmapScaler(&scaler);
            if (FAILED(hr)) break;
            hr = scaler->Initialize(frame, targetW, targetH, WICBitmapInterpolationModeFant);
            if (FAILED(hr)) break;
            sourceToConvert = scaler;
        }

        hr = factory->CreateFormatConverter(&converter);
        if (FAILED(hr)) break;
        hr = converter->Initialize(sourceToConvert, GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom);
        if (FAILED(hr)) break;

        BITMAPINFO bmi{};
        bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        bmi.bmiHeader.biWidth = static_cast<LONG>(targetW);
        bmi.bmiHeader.biHeight = -static_cast<LONG>(targetH);
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;

        void* bits = nullptr;
        hbmp = CreateDIBSection(nullptr, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
        if (!hbmp || !bits) {
            hr = E_OUTOFMEMORY;
            break;
        }

        const UINT stride = targetW * 4;
        const UINT bufSize = stride * targetH;
        hr = converter->CopyPixels(nullptr, stride, bufSize, static_cast<BYTE*>(bits));
        if (FAILED(hr)) {
            DeleteObject(hbmp);
            hbmp = nullptr;
            break;
        }

        *phbmp = hbmp;
        *pdwAlpha = WTSAT_ARGB;
        hbmp = nullptr;
    } while (false);

    if (hbmp) DeleteObject(hbmp);
    if (converter) converter->Release();
    if (scaler) scaler->Release();
    if (frame) frame->Release();
    if (decoder) decoder->Release();
    if (wicStream) wicStream->Release();
    factory->Release();
    return hr;
}

class CEpubThumbProvider final : public IInitializeWithStream, public IThumbnailProvider {
public:
    CEpubThumbProvider() : m_ref(1) { InterlockedIncrement(&g_cDllRef); }
    ~CEpubThumbProvider() { InterlockedDecrement(&g_cDllRef); }

    IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == kIID_IThumbnailProvider) {
            *ppv = static_cast<IThumbnailProvider*>(this);
        } else if (riid == kIID_IInitializeWithStream) {
            *ppv = static_cast<IInitializeWithStream*>(this);
        } else {
            *ppv = nullptr;
            return E_NOINTERFACE;
        }
        AddRef();
        return S_OK;
    }

    IFACEMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&m_ref));
    }

    IFACEMETHODIMP_(ULONG) Release() override {
        ULONG c = static_cast<ULONG>(InterlockedDecrement(&m_ref));
        if (c == 0) delete this;
        return c;
    }

    IFACEMETHODIMP Initialize(IStream* pstream, DWORD) override {
        if (!pstream) return E_INVALIDARG;
        m_coverBytes.clear();

        LARGE_INTEGER zero{};
        pstream->Seek(zero, STREAM_SEEK_SET, nullptr);

        STATSTG st{};
        size_t maxRead = 64 * 1024 * 1024;
        std::vector<uint8_t> zipBuf;
        if (SUCCEEDED(pstream->Stat(&st, STATFLAG_NONAME)) && st.cbSize.QuadPart > 0) {
            if (st.cbSize.QuadPart > maxRead) return E_FAIL;
            zipBuf.reserve(static_cast<size_t>(st.cbSize.QuadPart));
        }

        uint8_t chunk[65536];
        ULONG readBytes = 0;
        while (SUCCEEDED(pstream->Read(chunk, sizeof(chunk), &readBytes)) && readBytes > 0) {
            if (zipBuf.size() + readBytes > maxRead) return E_FAIL;
            zipBuf.insert(zipBuf.end(), chunk, chunk + readBytes);
        }

        if (zipBuf.empty()) return E_FAIL;
        if (!FindEpubCover(zipBuf, m_coverBytes)) return E_FAIL;
        return S_OK;
    }

    IFACEMETHODIMP GetThumbnail(UINT cx, HBITMAP* phbmp, WTS_ALPHATYPE* pdwAlpha) override {
        if (!phbmp || !pdwAlpha) return E_POINTER;
        *phbmp = nullptr;
        *pdwAlpha = WTSAT_UNKNOWN;
        if (m_coverBytes.empty()) return E_FAIL;
        return RenderCoverToBitmap(m_coverBytes, cx, phbmp, pdwAlpha);
    }

private:
    long m_ref;
    std::vector<uint8_t> m_coverBytes;
};

class CClassFactory final : public IClassFactory {
public:
    CClassFactory() : m_ref(1) { InterlockedIncrement(&g_cDllRef); }
    ~CClassFactory() { InterlockedDecrement(&g_cDllRef); }

    IFACEMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_IClassFactory) {
            *ppv = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    IFACEMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&m_ref));
    }

    IFACEMETHODIMP_(ULONG) Release() override {
        ULONG c = static_cast<ULONG>(InterlockedDecrement(&m_ref));
        if (c == 0) delete this;
        return c;
    }

    IFACEMETHODIMP CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
        if (pUnkOuter) return CLASS_E_NOAGGREGATION;
        CEpubThumbProvider* p = new CEpubThumbProvider();
        HRESULT hr = p->QueryInterface(riid, ppv);
        p->Release();
        return hr;
    }

    IFACEMETHODIMP LockServer(BOOL fLock) override {
        if (fLock) InterlockedIncrement(&g_cDllRef);
        else InterlockedDecrement(&g_cDllRef);
        return S_OK;
    }

private:
    long m_ref;
};

} // namespace

STDAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, void** ppv) {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (rclsid != CLSID_BookOSEpubThumb) return CLASS_E_CLASSNOTAVAILABLE;
    CClassFactory* f = new CClassFactory();
    HRESULT hr = f->QueryInterface(riid, ppv);
    f->Release();
    return hr;
}

STDAPI DllCanUnloadNow(void) {
    return g_cDllRef > 0 ? S_FALSE : S_OK;
}

BOOL APIENTRY DllMain(HMODULE, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        DisableThreadLibraryCalls(nullptr);
    }
    return TRUE;
}
