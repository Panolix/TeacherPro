// macOS fallback when the Tesseract CLI is absent. Use local, accurate
// recognition and convert line observations to the same layout input as TSV.
ObjC.import("Vision");
function run(argv) {
  const request = $.VNRecognizeTextRequest.alloc.init;
  request.recognitionLevel = 0; // VNRequestTextRecognitionLevelAccurate
  request.recognitionLanguages = $(["de-DE", "en-US"]);
  request.usesLanguageCorrection = true;
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(
    $.NSURL.fileURLWithPath(argv[0]), $.NSDictionary.dictionary,
  );
  const error = Ref();
  if (!handler.performRequestsError($([request]), error)) throw Error(ObjC.unwrap(error[0].localizedDescription));
  const lines = [];
  for (let i = 0; i < request.results.count; i++) {
    const observation = request.results.objectAtIndex(i);
    const candidate = observation.topCandidates(1).firstObject;
    const box = observation.boundingBox;
    lines.push({
      x: Math.round(box.origin.x * 10000),
      y: Math.round((1 - box.origin.y - box.size.height / 2) * 10000),
      w: Math.round(box.size.width * 10000), h: Math.round(box.size.height * 10000),
      conf: Math.round(candidate.confidence * 100), text: ObjC.unwrap(candidate.string).replace(/[\r\n\t]/g, " "),
    });
  }
  lines.sort((a, b) => a.y - b.y);
  const rows = [];
  for (const line of lines) {
    const row = rows[rows.length - 1];
    if (row && line.y - row[0].y < Math.min(line.h, row[0].h) / 2) row.push(line);
    else rows.push([line]);
  }
  const tsv = ["level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"];
  rows.forEach((row, i) => row.sort((a, b) => a.x - b.x).forEach((r, j) => {
    tsv.push([5, 1, 1, 1, i + 1, j + 1, r.x, r.y, r.w, r.h, r.conf, r.text].join("\t"));
  }));
  return tsv.join("\n");
}
