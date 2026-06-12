# PDFium commit log lessons, 2023-01-01 to 2026-06-13

Source scope:

- Entry point read in Chrome: https://pdfium.googlesource.com/pdfium.git/+log
- Range traversed: commits from 2023-01-01 through current PDFium Gitiles HEAD observed during this run.
- Observed HEAD: https://pdfium.googlesource.com/pdfium.git/+/eee4375737f7647ce69053ae4fc3639c233f2b02
- Non-merge commits inspected by local mirror metadata: about 3626 from 2023-01-01 onward. The notes below intentionally summarize reusable PDF engineering lessons instead of copying commit logs.

## Rendering: validate numeric ranges before loop bounds, bitmap dimensions, and casts

PDF rendering code often converts PDF numbers into integer loop bounds, bitmap dimensions, pixel coordinates, or backend-specific scalar types. Treat every number from a PDF as hostile until it has been checked for finiteness, bounds, and semantic validity.

Problem scenarios:

- A malformed tiling pattern omitted `/XStep` and `/YStep`, producing non-finite or invalid tile iteration bounds during rendering.
- Very large or negative destination image dimensions could reach undefined behavior in image stretching or Skia startup paths.
- Rendering paths that multiply widths, heights, strides, or coordinates can overflow silently before reaching lower-level raster backends.

Reusable guidance:

- Validate pattern step values before computing repeated tile ranges. Reject non-finite values and out-of-range rounded values before casting to integer.
- Centralize dimension checks so both generic and Skia-specific image paths share the same validity rules.
- Prefer checked/safe arithmetic for renderer paths that combine bitmap sizes, offsets, and scale factors.
- Add regression PDFs or pixel tests for malformed patterns and extreme dimensions; malformed rendering inputs should fail safely, not create infinite loops, UB, or crashes.

Sources:

- `Avoid invalid tiling pattern ranges`, commit https://pdfium.googlesource.com/pdfium.git/+/d83824a619e911715e614a4138c9074a31a061f3
- `Limit the maximum destination image size in CStretchEngine`, commit https://pdfium.googlesource.com/pdfium.git/+/83c48205341cdd769acaecfec200b14145c18277
- `Use safe arithmetic in CFX_PSRenderer::DrawDIBits()`, commit https://pdfium.googlesource.com/pdfium.git/+/bce2e672827992dcd7289e2872ca10c5c20bf056
- `Avoid divide by zero in CFX_ImageTransformer`, commit https://pdfium.googlesource.com/pdfium.git/+/518210c82872d7bb932937fd0ee1cea635530544
- `Check for integer overflows in FPDFBitmap_FillRect()`, commit https://pdfium.googlesource.com/pdfium.git/+/0c83d12c1af12cf67e8bab47312ff76a84a6afbf

Tags: rendering, safety, bitmap, arithmetic, fuzzing

## Rendering: preserve alpha and bitmap format contracts across progressive rendering

Embedders may pass in premultiplied alpha buffers and expect the same format after rendering. If an internal rendering path converts to straight alpha or another layout, it must restore the original contract before returning.

Problem scenarios:

- Progressive rendering converted premultiplied alpha bitmaps to straight alpha, so embedders could double-convert or composite incorrectly when blend modes produced final alpha.
- Rendering through Skia into intermediate bitmaps required explicit unpremultiplication before handing pixels to other devices.
- Public bitmap APIs can expose unusable buffers if palette-backed data is returned without a way for callers to read the palette.

Reusable guidance:

- Track the input bitmap format and premultiplication state through the render pipeline.
- Assert or test that progressive rendering leaves the bitmap format unchanged.
- Be explicit when crossing renderer backends: Skia, AGG, GDI, and public FPDF bitmap APIs may have different expectations for premultiplied alpha, byte order, and palette support.
- If a public API cannot expose all representation details, convert to a representation the API can faithfully describe.

Sources:

- `[Skia] Track premul state in fpdf_progressive.cpp`, commit https://pdfium.googlesource.com/pdfium.git/+/5d520aead6b4ee001a26324e771f07d19b579798
- `Check bitmap format is the same before/after progressive rendering`, commit https://pdfium.googlesource.com/pdfium.git/+/08f3c8a7a7828722ce76f19d87327b1ff0965844
- `Add missing UnPreMultiply() call when processing transparencies`, commit https://pdfium.googlesource.com/pdfium.git/+/e130a1431925e1987d80a7bb9ceacabcd75339b0
- `Skia: Call UnPreMultiply() in FPDF_RenderPage()`, commit https://pdfium.googlesource.com/pdfium.git/+/5cdaf28d07a78d6b3d17aebf6efcc05cd8f2fec7
- `Fix unusable FPDFBitmap_GetBuffer() return values`, commit https://pdfium.googlesource.com/pdfium.git/+/1e1e17305dbb74113b32a1b888743d4de3e24438

Tags: rendering, progressive-rendering, alpha, bitmap, skia, compatibility

## Rendering compatibility: implement PDF line dash semantics per spec, even when backends lack native support

PDF dash arrays and phases have PDF-specific semantics. Raster backends may not implement all of them directly, so renderer code must adapt the PDF model to backend constraints.

Problem scenarios:

- AGG did not support negative dash phases until PDFium added logic following ISO 32000-2 section 8.4.3.6.
- Skia and AGG both needed special handling for odd-sized dash arrays. PDF odd arrays alternate on/off after each pass, while backend dash APIs may require even-sized pairs.

Reusable guidance:

- Do not assume backend dash APIs are semantically equivalent to PDF dash arrays.
- Normalize odd-sized dash arrays by repeating the array where required, and apply transformations uniformly to every dash/gap element.
- Keep backend-specific fixes aligned through shared pixel tests so AGG, Skia, GDI, and platform renderers do not drift.

Sources:

- `[AGG] Support negative dash phases`, commit https://pdfium.googlesource.com/pdfium.git/+/f972b61d8c6a2b4515236f837c1fe4ece239743c
- `[AGG] Handle odd-sized dashed line arrays correctly`, commit https://pdfium.googlesource.com/pdfium.git/+/dc264b3b7e9af4130b42fea25d337609e42c7a61
- `[Skia] Handle odd-sized dashed line arrays correctly`, commit https://pdfium.googlesource.com/pdfium.git/+/287d53eaa4b362c24c2a49307ede0d930383aa67

Tags: rendering, dashed-lines, pdf-spec, skia, agg, compatibility

## Rendering and annotation appearance: never mutate shared Form XObject state while normalizing context

PDF Form XObjects can be shared by multiple annotations or wrapper objects. Mutating a shared stream's matrix or resources while rendering one path can corrupt later renderings through another path.

Problem scenario:

- `CPDF_AnnotContext::SetForm()` normalized a form stream by mutating its matrix to identity. If one annotation accessed a shared Form XObject directly and another accessed it through a wrapper form, the first access changed the shared matrix values for the second path.

Reusable guidance:

- Treat shared page objects, form XObjects, streams, and resource dictionaries as immutable during parse/render normalization.
- Apply inverse or parent transforms in render context rather than rewriting the underlying stream dictionary.
- Add tests where the same Form XObject is reached through direct and indirect annotation paths.

Sources:

- `Fix shared form XObjects mutating matrix values`, commit https://pdfium.googlesource.com/pdfium.git/+/4e6f809c8026f4db3c892827441ae29c8319ac07

Tags: rendering, annotation, form-xobject, state, compatibility

## Parsing: page tree code must distinguish `/Page` and `/Pages` robustly

Real-world PDFs often violate the spec by missing `/Type` or by using malformed page tree dictionaries. Page traversal and page import code should make careful, explicit decisions instead of guessing from one field such as `/Kids`.

Problem scenarios:

- `TraversePDFPages()` treated a dictionary without `/Kids` as a page dictionary, even when it was actually a `/Pages` node.
- Import/delete paths needed better object type detection because some PDFs omit required `/Type` values, and viewers commonly tolerate this.

Reusable guidance:

- Implement a page-node classifier that can distinguish page dictionaries from pages-tree nodes using all available evidence, not only `/Kids`.
- Be liberal in what is accepted from real-world PDFs, but document when the parser rejects invalid structures.
- Update tests that were asserting the old invalid behavior; crash-resistance tests should not depend on a malformed document loading successfully.

Sources:

- `Fix page/pages dictionary confusion in CPDF_Document::TraversePDFPages()`, commit https://pdfium.googlesource.com/pdfium.git/+/3fe931553d7c602f4f89644d5973000cf9f01be3
- `Fix object type detection in CPDF_Document::InsertDeletePDFPage()`, commit https://pdfium.googlesource.com/pdfium.git/+/43d835b47bd11fe0c501e5f2de0d62ca5065c40a

Tags: parsing, page-tree, compatibility, malformed-pdf

## Parsing: xref limits and precedence rules need explicit invariants

Cross-reference data is both security-sensitive and compatibility-sensitive. Limits that prevent OOM or CHECK failures must be intuitive, consistently applied, and large enough for real-world PDFs.

Problem scenarios:

- Cross-reference stream loading needed to check size before resizing object maps.
- Arbitrary object-number limits blocked real PDFs. Before hardening, such PDFs could trigger CHECK failures.
- V5 xref entries should be able to overwrite older entries when parsing from oldest to newest, but should not overwrite newer entries when parsing starts from newest.

Reusable guidance:

- Define maximum object number and maximum xref size as actual inclusive limits, not "first bad value"; make comparisons consistent.
- Validate xref stream size before allocating or resizing data structures.
- Encode xref precedence rules based on parse direction and PDF incremental update semantics.
- Cover minimum and maximum object numbers in parser unit tests.

Sources:

- `Limit xref size in CPDF_Parser::LoadCrossRefStream()`, commit https://pdfium.googlesource.com/pdfium.git/+/2dd93bc07022815736c0c5060f6524d60e9f5187
- `Increase CPDF_Parser::kMaxObjectNumber`, commit https://pdfium.googlesource.com/pdfium.git/+/cf87d32b91e9213ed6ff4bea27d10cdd75403731
- `Make kMaxObjectNumber and kMaxXRefSize more intuitive`, commit https://pdfium.googlesource.com/pdfium.git/+/f3bc485137dd0bb33259ba448f7a049395489926
- `Allow ProcessCrossRefV5Entry() to overwrite existing entries`, commit https://pdfium.googlesource.com/pdfium.git/+/5636e90a899fdf710ea2e134251bd7d590b12cd1

Tags: parsing, xref, incremental-update, safety, compatibility

## Parsing: lookup-only operations must not mutate NameTree or object arrays

Read-only lookup helpers can accidentally invalidate objects if they normalize, truncate, or recreate array entries while traversing. This is dangerous when callers hold raw pointers or when traversal happens inside link/name tree resolution.

Problem scenarios:

- A NameTree lookup truncated `/Limits` for lookup-only operations, creating theoretical object invalidation while traversing links.
- Recreating `/Limits` string objects caused unnecessary churn and could stale raw pointers.

Reusable guidance:

- Keep lookup-only traversal side-effect-free.
- If normalization is necessary, swap or reorder existing objects in place rather than destroying and recreating them.
- Treat object lifetime and pointer stability as part of the API contract for parser/document helpers.

Sources:

- `Do not truncate /Limits array for lookup-only operations`, commit https://pdfium.googlesource.com/pdfium.git/+/df3e2a600e0d961f15f9b01d479550ff74f7124f
- `Reduce object churn in CPDF_NameTree::GetNodeLimits`, commit https://pdfium.googlesource.com/pdfium.git/+/7c53431c7e353de36f70df5fddd0e397ad9d79cf

Tags: parsing, nametree, object-lifetime, safety, performance

## Parser/tokenizer edge cases need regression tests for single-character delimiters and offsets

Small parser offset errors often produce large compatibility failures. Content stream parsing, simple token parsers, and color-space lookup logic should have unit tests for exact offsets and delimiters.

Problem scenarios:

- `CPDF_StreamContentParser::FindColorSpace()` skipped seven characters after `"Device"` instead of six, turning `DeviceCMYK` into a lookup for `DefaultMYK` instead of `DefaultCMYK`.
- `CPDF_SimpleParser` skipped a `>` delimiter in a particular case.

Reusable guidance:

- Unit-test parser helpers around prefix lengths, delimiters, empty tokens, and off-by-one positions.
- Prefer named constants or exact prefix-length helpers over hand-written numeric offsets.
- For content stream lookup, include common device color spaces and their default-resource overrides in tests.

Sources:

- `Fix length botch in CPDF_StreamContentParser::FindColorSpace()`, commit https://pdfium.googlesource.com/pdfium.git/+/f5142fa981f4042c718187d32a2c225756c0bd76
- `Fix CPDF_SimpleParser skipping a '>' delimiter`, commit https://pdfium.googlesource.com/pdfium.git/+/5706997dfea1966a43eb6502782a9c754f6e665c

Tags: parsing, content-stream, colorspace, tokenizer, tests

## Text extraction/search: text search bounds must handle spaces and out-of-range starts carefully

Text search APIs work over derived text layout data, not plain strings. Boundary checks must protect against crashes without breaking legitimate matches.

Problem scenarios:

- `FPDFText_FindNext()` could access out of bounds when the start position went outside page text.
- A crash fix then regressed search behavior by preventing valid matches; the corrected behavior only applied a page-text-bound check when the search term had a trailing space.

Reusable guidance:

- Separate crash-prevention bounds checks from semantic filters.
- Add both "crash reproduction" and "still finds term" tests after fixing text search bugs.
- Treat spaces, trailing spaces, hyphenation, and layout-derived text positions as high-risk text search cases.

Sources:

- `Avoid out-of-bound access in CPDF_TextPageFind::FindNext()`, commit https://pdfium.googlesource.com/pdfium.git/+/2d34bcaab43d5a20e9c0a2cc537c778366cf1d1f
- `Fix regression where FPDFText_FindNext() cannot find the search term`, commit https://pdfium.googlesource.com/pdfium.git/+/704cc481cb59b96a9a23119ae2aa850836d0d433

Tags: text, search, bounds, regression-tests

## Text encoding: handle UTF-16 surrogate pairs before PDF-specific string processing

PDF text strings may contain UTF-16BE/LE data and code points outside the BMP. Platform `wchar_t` width differences make this especially risky: Windows uses 2-byte `wchar_t`, while many non-Windows platforms use 4-byte `wchar_t`.

Problem scenarios:

- `WideString::ToUTF16LE()` truncated non-BMP characters on non-Windows platforms, breaking APIs that expect UTF-16 output, such as bookmark title retrieval.
- UTF-16 decoding fused surrogate pairs in ad hoc places; language-code stripping should happen after complete UTF-16 decoding.

Reusable guidance:

- Make UTF-16LE/BE conversion routines own surrogate splitting and fusing.
- Perform Unicode decoding before PDF-specific language-code stripping.
- Test text strings containing non-BMP characters on non-Windows and Windows targets.
- Avoid conversion APIs that silently add terminators unless the caller explicitly needs FPDF-style null termination.

Sources:

- `Make WideString::ToUTF16LE() do surrogate splitting if needed`, commit https://pdfium.googlesource.com/pdfium.git/+/fea01fa9e2a82abd5f6d1117725a4afd01102236
- `Make WideString's FromUTF16BE / FromUTF16LE do surrogate fusing`, commit https://pdfium.googlesource.com/pdfium.git/+/d06523d84bb3152be44a07e8cf0ca7fe30c8bc8e
- `In PDF_DecodeText() UTF-16, do surrogate fusion before language code stripping`, commit https://pdfium.googlesource.com/pdfium.git/+/d1debc7735c5e84c1f750dd3b94edcaa031291ba

Tags: text, unicode, utf16, compatibility, cross-platform

## Fonts: validate font metadata and avoid assuming FreeType helper outputs mean what their names suggest

PDF fonts and external fonts expose imperfect metadata. Some values are inferred from PDF fields such as `/StemV`; some are backend-specific; some APIs return indices rather than counts.

Problem scenarios:

- `FPDFText_LoadFont()` treated the glyph index returned by `FT_Get_First_Char()` as a glyph count, even though the index can legitimately be 0.
- Font weight inferred from `/StemV` could be outside expected ranges and needed fallback behavior.
- Subset font names follow `XXXXXX+OrigFontName`; checking for `+` at the wrong index caused off-by-one handling.

Reusable guidance:

- Validate font metadata against expected ranges before feeding it into font matching or substitution.
- Read backend documentation carefully: an output glyph index is not a glyph count.
- Add unit tests for subset prefixes, zero glyph indices, unusual `/StemV`, and missing or malformed font dictionaries.

Sources:

- `Fix how FPDFText_LoadFont() detects font glyph count`, commit https://pdfium.googlesource.com/pdfium.git/+/2af0a20e35e48ec24d5571c2a59f58f1bdd12af4
- `Check for out of range values in CPDF_SimpleFont::LoadSubstFont()`, commit https://pdfium.googlesource.com/pdfium.git/+/3b743e58fe23464e949f5942c07394ce71aa6f5d
- `Fix off-by-one error in CPDF_SimpleFont::LoadCommon()`, commit https://pdfium.googlesource.com/pdfium.git/+/2c55d42f8785c9f0fed80c3e653bb5fc4007b908

Tags: font, freetype, metadata, validation, compatibility

## Fonts and generated PDFs: preserve spacing, widths, `/ToUnicode`, and CFF metadata during save/subset

PDF generation and editing must preserve enough font information for rendering and text extraction after save. Optimizing file size must not remove semantic mappings that callers rely on.

Problem scenarios:

- Page content generation used `Tj` for text output, losing per-character spacing. Switching to `TJ` allowed both character codes and spacing deltas to be emitted.
- Font subsetting should remove unused `/ToUnicode` and `/W` entries for size, but existing extraction/rendering tests should remain unchanged.
- OpenType CFF font subsetting needed correct subtype, flags, and related dictionary entries, especially for common non-Latin fonts.
- CID font `/W` generation broke when the actual character sequence had gaps.

Reusable guidance:

- Use `TJ` when generated text needs to preserve glyph positioning or spacing.
- When subsetting, subset `/ToUnicode` and `/W` together and verify both rendering and text extraction.
- Treat OpenType CFF and CJK/non-Latin fonts as first-class save targets; check font descriptor, subtype, widths, and ToUnicode output.
- Test sparse character sequences and non-contiguous CID widths.

Sources:

- `Fix PDF generation not accounting for text spacing`, commit https://pdfium.googlesource.com/pdfium.git/+/05e4858256a8b18e3c3a550d1b8b1a293f5232a2
- `Introduce CPDF_FontSubsetter to subset new fonts on PDF save`, commit https://pdfium.googlesource.com/pdfium.git/+/4f046db1f31d7bb2e53ab7dd12e48b837ac568be
- `Subset /ToUnicode streams during font subsetting`, commit https://pdfium.googlesource.com/pdfium.git/+/546af275baf6ef36fa896330dadc1960a5160d2d
- `Subset the /W array during font subsetting`, commit https://pdfium.googlesource.com/pdfium.git/+/ede18738c1a1ea50a0c2da655456fe21d720c924
- `Update PDF objects correctly when subsetting OpenType CFF fonts`, commit https://pdfium.googlesource.com/pdfium.git/+/e7bc1f3ec6602850a0c7e1b11089e56c7c483570
- `Fix CID Font /W array output error`, commit https://pdfium.googlesource.com/pdfium.git/+/69b6d1ffe41229ee039fe909e995840bfd6a35dc

Tags: font, text, pdf-generation, save, subsetting, tounicode, cid

## Fonts: ToUnicode parsing and reverse lookup should be validated and performant

ToUnicode maps are central to text extraction, search, copy/paste, accessibility, and some rendering tests. They are also easy to parse incorrectly because of CMap ranges and CID code constraints.

Problem scenarios:

- ToUnicode CID values should be limited to 16-bit values; invalid ranges where low > high must be rejected.
- Reverse lookup in `CPDF_ToUnicodeMap` was optimized because it is a hot path.
- Tests were added for bfrange behavior above `0xffff` and Non-BMP Unicode lookup.

Reusable guidance:

- Enforce CID code bounds and reject malformed bfchar/bfrange data early.
- Keep reverse lookup data structures efficient if text editing, extraction, or save paths call them frequently.
- Include Non-BMP Unicode, invalid ranges, bracket mismatch, and `0xffff` boundary tests.

Sources:

- `Do more validation in CPDF_ToUnicodeMap`, commit https://pdfium.googlesource.com/pdfium.git/+/68c406a94ae685e5c73f12dccac6bdebf8d6bc0f
- `Limit the CID code values in CPDF_ToUnicodeMap`, commit https://pdfium.googlesource.com/pdfium.git/+/8f80186bed5504c9e4ab9a93890cbea8bfc4f1e7
- `Make CPDF_ToUnicodeMap::ReverseLookup() faster`, commit https://pdfium.googlesource.com/pdfium.git/+/41d163ef05af80b13d2f5af703640296bf6f080b

Tags: font, tounicode, cmap, text-extraction, performance, validation

## Font fallback and platform font managers need charset-aware, per-request behavior

Font fallback differs by platform and script. Relying on incomplete charset mappings or upfront enumeration can cause missing glyphs, wrong fallback fonts, or platform divergence.

Problem scenarios:

- Folder font scanning missed charsets from the OS/2 table; Hebrew fallback changed once these were included.
- Johab was mapped as Hangul instead of Johab, and Vietnamese/OEM charset support was missing.
- Android font charset return values were wrong in a path mostly ignored by one mapper but exposed by tests.
- A new `FPDF_SYSFONTINFO` version enabled per-request font matching instead of upfront enumeration.

Reusable guidance:

- Extract and preserve charset flags from authoritative font tables such as OS/2.
- Keep platform font managers converging on shared charset and fallback logic.
- Prefer per-request font matching when upfront enumeration is expensive, incomplete, or platform-inconsistent.
- Test script-specific fallback cases: Hebrew, Johab, Vietnamese, CJK, OEM, and Android/Linux folder scanning.

Sources:

- `Include missing charsets in CFX_FolderFontInfo from OS2 table`, commit https://pdfium.googlesource.com/pdfium.git/+/a07c51256914efce65ca4ca70155b7771021bd17
- `Correct Johab mapping and add Vietnamese/OEM support`, commit https://pdfium.googlesource.com/pdfium.git/+/30d9aedac9babff9ee5fc22cca49e3e21fec5bf0
- `Fix return value in CFX_AndroidFontInfo::GetFontCharset()`, commit https://pdfium.googlesource.com/pdfium.git/+/823f1c20568ff1f228b9a314fc6f8e5f1a5c5ae3
- `Add FPDF_SYSFONTINFO version 2 for per-request font matching`, commit https://pdfium.googlesource.com/pdfium.git/+/c2e74df913f0ceb04faaf460b19ad688544b981f

Tags: font, fallback, charset, android, linux, compatibility

## Skia text and font backends need cross-backend parity checks

Skia, FreeType, Fontations, and platform font managers can disagree on metrics, bounding boxes, and glyph transforms. Adding an alternate font backend requires parity tests instead of assuming equivalent results.

Problem scenarios:

- Skia text rendering used a run-wide `scaleX` in a path where per-character scale could differ, producing wrong x scale.
- Fontations/Skia checks exposed missing font metrics in bounding box validation and width calculation differences.
- Skia font parsing checks were made explicit when requested.

Reusable guidance:

- Do not cache run-level glyph scale or metrics unless all glyphs in the run have been proven compatible.
- When introducing a new font backend, run both old and new backend calls in parallel under checks and compare results.
- Add pixel tests for platform-specific Skia output, especially macOS/Windows/Linux differences.

Sources:

- `[Skia] Fix rendering text with the wrong x scale`, commit https://pdfium.googlesource.com/pdfium.git/+/358e34f3348519636821b92302f894dd322ea65a
- `Always parse fonts with skia when checks requested`, commit https://pdfium.googlesource.com/pdfium.git/+/30ef797c5b548a33a90906aa4f810c9959cdf8a5
- `Fix width calculation under skia in CFX_Face`, commit https://pdfium.googlesource.com/pdfium.git/+/b66c914fb66bf73cf81267969c21de9f11386069
- `Fix missing use of fontmetrics when checking skia bounding boxes`, commit https://pdfium.googlesource.com/pdfium.git/+/3fbf45d475a9d1394c18f4c9bccfa92cc721877a
- `Skia: Enable fallback code in CFX_GlyphCache::GetDeviceCache() for macOS`, commit https://pdfium.googlesource.com/pdfium.git/+/d57b905e0db8b9d9ae419c62f41025eaa0cd4733

Tags: font, text-rendering, skia, fontations, metrics, compatibility

## Text APIs: bounding boxes and text mutation APIs must validate font data and charcode input

Text APIs expose derived geometry and editable text operations. Bad font metrics or malformed charcodes can crash or return unusable geometry.

Problem scenarios:

- `FPDFText_GetLooseCharBox()` produced overly tall boxes when ascent/descent values were bad; bounding top/bottom by `/FontBBox` reduced damage from malformed font metrics.
- `FPDFText_SetText()` and `FPDFText_SetCharcodes()` needed crash fixes.
- `FPDFText_SetPositions()` was added as an experimental API for explicit per-character placement.

Reusable guidance:

- Treat `/Ascent`, `/Descent`, and other font metrics as untrusted; validate against `/FontBBox`.
- Validate charcodes before mutating text objects.
- For edited text, prefer APIs that can preserve explicit glyph positions when layout fidelity matters.

Sources:

- `Bound FPDFText_GetLooseCharBox() top/bottom by /FontBBox`, commit https://pdfium.googlesource.com/pdfium.git/+/2558d5d970fb3bf6c45e8580c20df91fb9c23ddd
- `Fix crashes in FPDFText_SetText() and FPDFText_SetCharcodes()`, commit https://pdfium.googlesource.com/pdfium.git/+/6d88cd21f4bd645339f185c6bf1975cc3c4276a1
- `Add experimental FPDFText_SetPositions() API`, commit https://pdfium.googlesource.com/pdfium.git/+/d5960c8270a7d06203316c2d6f0ba606547fdb07

Tags: text, font, api, geometry, editing, safety

## Forms and JavaScript: assume re-entrancy can invalidate form environment pointers

PDF form JavaScript can re-enter embedder code and trigger cleanup while a method is still running. Any pointer to form environments, fields, widgets, or annotations must be revalidated after re-entrant calls.

Problem scenarios:

- `CJS_Field::set_display()` had order-of-evaluation and re-entrancy variants where `form_fill_env_` could become invalid.
- Code was hardened to avoid accessing `form_fill_env_` until after the last re-entrant JS call.
- Checkbox `OnChar()` had a potential use-after-free concern.

Reusable guidance:

- Identify JS callbacks and embedder hooks as re-entrancy boundaries.
- After any re-entrant call, re-check environment, document, annotation, widget, and field pointers before use.
- Avoid relying on C++ argument evaluation order when expressions can invoke callbacks or touch mutable PDF form state.

Sources:

- `Avoid order-of-evaluation issues in CJS_Field::set_display()`, commit https://pdfium.googlesource.com/pdfium.git/+/9f6089d4d38d4fd67b9411d0d2de54c0c5ca8023
- `Fix variants of prior CJS_Field::set_display() issue`, commit https://pdfium.googlesource.com/pdfium.git/+/fa5db8d5509374c3014314771dd7f3621375402f
- `Do not access form_fill_env_ until after last re-entrant JS call`, commit https://pdfium.googlesource.com/pdfium.git/+/63d9c7846edfa53116c31ee7119e9684a7b664c2
- `Fix potential UAF in CFFL_CheckBox::OnChar()`, commit https://pdfium.googlesource.com/pdfium.git/+/e14569d5800ff6728c21a48c87271fb69dce8278

Tags: forms, javascript, reentrancy, uaf, safety

## XFA/form layout: parent pointers and layout objects may be absent

XFA and form layout code often traverses object graphs that are not guaranteed to be complete. Missing parents, missing documents, and partial layout state should be normal error cases.

Problem scenarios:

- `CXFA_FFNotify::OnValueChanged()` assumed a widget always had a parent.
- `CXFA_ViewLayoutProcessor::BreakOverflow()` needed null checks found during issue investigation.
- XFA layout processors received additional null checks to prevent crashes.

Reusable guidance:

- Treat parent, document, and layout processor pointers as optional unless construction invariants are local and proven.
- Add null-safe early exits in notification and overflow paths.
- Test malformed or partial XFA documents for crash resistance, not necessarily successful rendering.

Sources:

- `Fix null de-ref in CXFA_FFNotify::OnValueChanged()`, commit https://pdfium.googlesource.com/pdfium.git/+/23793f8cbd8749511f473274f2a2659ddaf4fdf7
- `Fix NULL-deref in CXFA_ViewLayoutProcessor::BreakOverflow()`, commit https://pdfium.googlesource.com/pdfium.git/+/a2a7ceb05b002d33d8576cff44a19783884a4138

Tags: xfa, forms, layout, null-deref, safety

## Annotation and form field public APIs should validate field type before accessing options

Public FPDF APIs must not rely on internal CHECKs for type safety. If a caller passes an annotation of the wrong type, return a safe failure rather than crashing.

Problem scenario:

- `FPDFAnnot_GetOptionCount()` and `FPDFAnnot_GetOptionLabel()` could hit CHECK failures when the input annotation was the wrong type.

Reusable guidance:

- Add explicit type/capability checks before calling form-field operations such as option counting.
- Keep public API behavior failure-oriented: null, false, zero, or error return instead of process termination.
- Add embedder tests for wrong-type annotations.

Sources:

- `Avoid crashes in FPDFAnnot_GetOptionCount() / FPDFAnnot_GetOptionLabel()`, commit https://pdfium.googlesource.com/pdfium.git/+/6bad735674d7e775078e8c8f109fa5aee1fe7e24
- `Fix crash in CPDF_InteractiveForm::AddTerminalField()`, commit https://pdfium.googlesource.com/pdfium.git/+/d9171e504fe92277b84bb20d098d756459a871f9

Tags: annotation, forms, public-api, validation, safety

## Page object activation/deactivation must preserve streams and resources for later reactivation

Editing APIs that deactivate page objects create a split between "not currently rendered/generated" and "deleted forever". Resource tracking must preserve enough information to reactivate objects later.

Problem scenarios:

- Deactivating the sole page object could delete its content stream. Reactivating it later caused content generation to update a missing stream and crash.
- Resource tracking removed resources used only by deactivated objects; if those objects were reactivated, their resources were gone.

Reusable guidance:

- Represent inactive objects separately from deleted objects.
- When content generation prunes resources, move inactive-object resources into a restorable map instead of deleting them.
- When regenerating content, check whether the previous content stream still exists; add a stream instead of updating a missing one.

Sources:

- `Fix FPDFPageObj_SetIsActive() crash`, commit https://pdfium.googlesource.com/pdfium.git/+/84a8011ec69d0e2de271c05be7d62979608040d9
- `Fix resource tracking when using FPDFPageObj_SetIsActive()`, commit https://pdfium.googlesource.com/pdfium.git/+/d9d7356d4fa3f9dd1b7a161d53d09e83c5f47f88

Tags: editing, page-object, resource-tracking, save, safety

## Flattening must preserve font encodings even when dictionaries look incomplete

Flattening can rewrite annotations and resources. It should avoid deleting or simplifying font encoding dictionaries just because they are missing optional keys.

Problem scenario:

- Flattening removed `Encoding` dictionaries that had no `/BaseEncoding`, causing incorrect output for PDFs that still needed those dictionaries.

Reusable guidance:

- Treat resource dictionaries as semantically meaningful even when they are non-minimal or missing optional fields.
- Add flattening regression tests with custom encodings and generated appearances.

Sources:

- `Avoid removing Encoding dicts with no /BaseEncoding when flattening`, commit https://pdfium.googlesource.com/pdfium.git/+/a4682f9a0f699288e7b84992d2096340133b74ac

Tags: flattening, font, encoding, annotation, compatibility

## Incremental save must include modified and new objects, not only metadata

Incremental save is easy to break because it intentionally writes only changes. The object selection logic must distinguish existing unchanged objects from modified/new objects.

Problem scenario:

- `CPDF_Creator::InitNewObjNumOffsets()` skipped all objects in incremental mode, so incremental saves contained metadata but omitted actual content modifications.

Reusable guidance:

- In incremental mode, explicitly include modified and new objects in the output object-number list.
- Test that the saved document both renders with modifications and contains expected incremental save markers.
- Keep non-incremental save behavior separate so existing-object skipping remains correct there.

Sources:

- `Fix incremental PDF save functionality for edited documents`, commit https://pdfium.googlesource.com/pdfium.git/+/2ddec2c6db6a368f166b5dd1039560dc322cb59b

Tags: save, incremental-save, editing, parser, compatibility

## Image/color: ICC profile validation should fall back when embedded profiles are inconsistent

PDFs may contain ICC profile streams whose declared component counts do not match the actual profile data. Marking the entire color space invalid can prevent images from rendering.

Problem scenarios:

- ICC profile component mismatch caused images not to render. Better behavior was to mark the profile unsupported and use an alternate path.
- sRGB profile detection needed to verify the profile has three components, not only an sRGB marker.
- ICC profile caching must include component count, because identical ICC bytes can be used with different stream dictionary component counts.

Reusable guidance:

- Validate ICC component count against the profile and PDF stream dictionary.
- Cache ICC profile data with component count as part of the key.
- Prefer fallback profiles over complete render failure when a malformed ICC profile is unsupported but an alternate path exists.

Sources:

- `Improve invalid ICC profile handling`, commit https://pdfium.googlesource.com/pdfium.git/+/9eec95782c4ecdae50cd8c8e9f88d3f8941db1cd
- `Validate sRGB ICC profiles have 3 components`, commit https://pdfium.googlesource.com/pdfium.git/+/a3325b69c36c81a31c756f7b2862bc95d9462295

Tags: image, color, icc, rendering, compatibility

## Image decoders: check allocation success before writing scanlines or buffers

Bitmap allocation failures and unsupported internal formats can lead to null buffers, bad public API output, or writes before error detection.

Problem scenarios:

- `ProgressiveDecoder` checked bitmap pointers but not `CFX_DIBitmap::Create()` results before writing buffers.
- Render device code needed to check `CreateCompatibleBitmap()` return values.
- `GetScanlineAs()` needed correction for 24-bpp bitmaps.

Reusable guidance:

- Check bitmap creation return values immediately and before any writes.
- Do not assume a non-null bitmap object owns a valid data buffer.
- Add tests for 24-bpp, 32-bpp, palette, and allocation-failure behavior.

Sources:

- `Check CFX_DIBitmap::Create() result in ProgressiveDecoder`, commit https://pdfium.googlesource.com/pdfium.git/+/40ee07642eca9e012fbb4e5aaf010d1890c4a878
- `Always check CFX_RenderDevice::CreateCompatibleBitmap() return value`, commit https://pdfium.googlesource.com/pdfium.git/+/e47319725ba84de9bea195de31c7751b5fd20364
- `Make CFX_DIBitmap::GetScanlineAs() work correctly for 24-bpp bitmaps`, commit https://pdfium.googlesource.com/pdfium.git/+/63aa98c481c69801aee3d5cbdcc339b6fc1fb9b9

Tags: image, bitmap, allocation, progressive-decoder, safety

## Third-party image/color libraries need downstream security patch discipline

PDF processors are exposed to complex image formats and color profiles. Vendored libraries such as OpenJPEG, libtiff, Little CMS, and libpng need active patching beyond version upgrades.

Problem scenarios:

- OpenJPEG CVEs and overflows needed cherry-picked upstream patches before or outside full version rolls.
- libtiff and Little CMS overflows were patched from upstream commits not yet in the latest versioned releases.
- TIFF decoding needed memory limits.

Reusable guidance:

- Track upstream CVE fixes and cherry-pick security patches when waiting for the next full vendor roll is too slow.
- Document downstream patches in `README.pdfium` or equivalent vendor metadata.
- Add memory limits around decoders that can allocate based on attacker-controlled dimensions or tiles.

Sources:

- `Patch CVE-2026-6192 in libopenjpeg`, commit https://pdfium.googlesource.com/pdfium.git/+/65c78d0727c665106efed287a687b37d41a49439
- `Cherry-pick OpenJPEG patch for CVE-2025-54874`, commit https://pdfium.googlesource.com/pdfium.git/+/83e6b42d10bd8482de0ba6def14ad46c4d8850f9
- `Patch another overflow in libtiff`, commit https://pdfium.googlesource.com/pdfium.git/+/50905070d1cd46f642dbfe62726931149c779a40
- `Patch an overflow in libtiff`, commit https://pdfium.googlesource.com/pdfium.git/+/ca8a943c247c208fd7a9cd21b4de049f22b93070
- `Patch an overflow in Little CMS`, commit https://pdfium.googlesource.com/pdfium.git/+/237bc015b08696881bf0a2007bec95d0aecf8e67
- `Set a memory limit for libtiff`, commit https://pdfium.googlesource.com/pdfium.git/+/910e2f41f127a222541d71f9a9475c245a19fc1d

Tags: security, image, openjpeg, libtiff, lcms, cve, memory

## JPEG2000 and image decoding performance: upstream targeted optimizations but measure with PDFs

Performance work should be tied to actual PDFs and representative page ranges, not only microbenchmarks.

Problem scenario:

- OpenJPEG NEON inverse wavelet transform patches improved JPEG2000 decoding on ARM. The commit measured a 50-page PDF with `pdfium_test` and `hyperfine`.

Reusable guidance:

- For codec performance, measure full PDF page rendering/decoding, not only isolated codec functions.
- Record hardware, command, document, page range, and before/after timing in the change or knowledge note.
- Prefer upstreamable codec optimizations and document which downstream patches have been upstreamed.

Sources:

- `Cherry-pick openjpeg changes to speed up jpeg2000 decoding on arm`, commit https://pdfium.googlesource.com/pdfium.git/+/096d774ab6b160c4c0795a0e9c2d6cb7f73e2d8a

Tags: performance, image, jpeg2000, openjpeg, arm

## JBIG2: implement spec corner cases and progressive state exactly

JBIG2 decoding has many subtle state machines and region composition rules. Progressive decoders must persist loop state correctly across pauses; image composition must follow ITU-T T.88 details.

Problem scenarios:

- Progressive unoptimized decoding of JBIG2 generic region template 1 reused scanline 0 because it used a local height variable instead of persistent `loop_index_`.
- Refinement regions needed to restrict reference bitmaps to the page-buffer subrect covered by the region.
- Region combination operator `REPLACE` was defined in the spec but not wired up.
- Files with more than four referred-to segments and refine-one symbols in Huffman symbol dictionaries needed fixes.

Reusable guidance:

- In progressive decoding, every loop that can pause must store its loop indices in persistent decoder state.
- Implement all spec-defined composition operators, even if rare.
- Restrict reference bitmaps and regions according to the segment's region info rather than the whole page buffer.
- Keep corpus tests for real-world or generated JBIG2 corner cases.

Sources:

- `Fix progressive unoptimized decoding of JBIG2 generic region with template 1`, commit https://pdfium.googlesource.com/pdfium.git/+/dbfa29d165bd26e3da189332460559e8fc08fbeb
- `jbig2: Restrict page buffer bitmap to region covered by refinement region`, commit https://pdfium.googlesource.com/pdfium.git/+/eaf8e95e67ea9483522cd79a1e072ceab1d1dbc6
- `Support JBIG2 region combination operator "REPLACE"`, commit https://pdfium.googlesource.com/pdfium.git/+/42de689c952753fbd9fee25649ad8b8e3d717ec9
- `Fix decoding of JBIG2 files with more than four referred-to segments`, commit https://pdfium.googlesource.com/pdfium.git/+/2a230b8e72a6379fd3ba68e7196451aec1893489
- `Fix reading refine-one symbols in huffman symbol dictionaries using refinement`, commit https://pdfium.googlesource.com/pdfium.git/+/a4c4d0ad14042202859e20ee10b7e704f1e3499b

Tags: image, jbig2, progressive-decoder, spec, compatibility

## JBIG2 and bitmap performance: bulk line access reduces repeated offset work

Hot image loops should avoid recomputing scanline offsets for each line when adjacent spans can be fetched in bulk.

Problem scenario:

- `CJBig2_Image::GetLine32()` repeatedly calculated line offsets. Replacing it with `GetLines32()` let the decoder work over spans and reduce repeated calculations.

Reusable guidance:

- Expose bulk span/scanline APIs for image loops that process neighboring rows.
- Keep ownership and bounds checks inside the image object so callers do not duplicate pitch arithmetic.

Sources:

- `Do line fetching inside CJBig2_Image in bulk`, commit https://pdfium.googlesource.com/pdfium.git/+/55f03afc8f1fc2528ad450cf41b331abbfc6da65

Tags: image, jbig2, performance, span, scanline

## PNG decoder migration: isolate codec backends behind explicit format contracts

Introducing a Rust-based or alternate PNG codec should not leak backend assumptions into the rest of the progressive decoder.

Problem scenarios:

- Rust PNG support was added behind build flags and later wired into XFA when `pdf_use_skia && pdf_enable_rust_png`.
- PNG decode could write directly into `device_bitmap_` because PNG paths did not need `ResampleScanline`.
- The code asserted that PNG `device_bitmap_` format is always `kBgra`, enabling simplification.

Reusable guidance:

- Gate new codec backends with build flags until behavior and tests stabilize.
- Make destination bitmap format explicit and CHECKed at backend boundaries.
- Remove temporary decode buffers when the codec can safely write to the final bitmap format.
- Keep XFA and core decoder paths aligned when they share image codecs.

Sources:

- `[rust png] Check device_bitmap's format is always kBgra for PNGs`, commit https://pdfium.googlesource.com/pdfium.git/+/f0f8a099a598efd39b39a1e75753ec9d58d1f7d4
- `[rust png] Decode PNGs directly into device_bitmap_`, commit https://pdfium.googlesource.com/pdfium.git/+/82125ddb85f7a1ceb30a186b9f1b17187480aa4f
- `[rust png] Support using Rust-based PNG codec in XFA implementation`, commit https://pdfium.googlesource.com/pdfium.git/+/7f43fd79213bd3e56fb793f1059c89fe82134633

Tags: image, png, rust, xfa, progressive-decoder, compatibility

## Fuzzing and memory limits: constrain bitmap allocations in harnesses too

Fuzzers can produce input that drives the engine into extreme bitmap allocations. Harnesses should fail early and keep the fuzzer exploring parser/renderer logic instead of repeatedly OOMing.

Problem scenario:

- `PDFiumFuzzerHelper` needed a bitmap memory limit because fuzz inputs could request very large bitmaps and hit OOM.

Reusable guidance:

- Add memory caps to fuzz render targets and decoder helpers.
- Treat allocation limits as part of fuzzing signal quality: avoid OOMs that hide more interesting crashes.

Sources:

- `Limit bitmap memory usage in PDFiumFuzzerHelper`, commit https://pdfium.googlesource.com/pdfium.git/+/debf26bdca27c26a3dd44049d937b019e77f5267

Tags: fuzzing, memory, bitmap, safety

## Renderer lifecycle: library destroy must reset global renderer/backend state

PDF libraries often have global module state. Init and destroy must be symmetric, especially when the embedder can choose a renderer backend.

Problem scenario:

- `FPDF_InitLibraryWithConfig()` could set the Skia renderer, but `FPDF_DestroyLibrary()` did not reset it. Re-initialization could inherit stale renderer selection.

Reusable guidance:

- Make destroy order the reverse of init order.
- Reset selected renderer, font manager, codec, and backend globals on destroy.
- Add lifecycle embedder tests that initialize with one backend, destroy, then initialize with another/default backend.

Sources:

- `Reset Skia renderer state in FPDF_DestroyLibrary()`, commit https://pdfium.googlesource.com/pdfium.git/+/cee3d1d43a485ff77e563a1892ebe6eef2c91a6a

Tags: lifecycle, rendering, skia, embedder-api, compatibility
