// JavaScript for Automation (macOS). Only system frameworks are used.
// The source path and page number arrive as arguments, never as script text.
ObjC.import("PDFKit");
ObjC.import("AppKit");

function run(argv) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (!doc.pageCount) throw Error("Cannot read PDF pages");
  if (argv.length === 1) return String(doc.pageCount);
  const page = doc.pageAtIndex(Number(argv[1]) - 1);
  const rect = page.boundsForBox(1); // crop box, in points
  // PDFKit reports the unrotated crop box but fits the displayed page into
  // the requested thumbnail. Swap the viewport to avoid shrinking quarter turns.
  const sideways = Math.abs(Number(page.rotation)) % 180 === 90;
  const width = Math.ceil((sideways ? rect.size.height : rect.size.width) * 300 / 72);
  const height = Math.ceil((sideways ? rect.size.width : rect.size.height) * 300 / 72);
  if (!(width > 0 && height > 0 && width * height <= 64000000)) throw Error("Unsupported PDF page size");
  const img = page.thumbnailOfSizeForBox($.NSMakeSize(width, height), 1);
  const rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);
  const data = rep.representationUsingTypeProperties(4, $.NSDictionary.dictionary); // PNG
  if (!data.writeToFileAtomically(argv[2], true)) throw Error("Cannot render PDF page");
}
