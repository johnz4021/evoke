// @evoke/core: how a flow is saved, the checker that decides what of it the code backs, drawings of screens, and
// reading the project without ever reading secrets.
export { check, type CheckReport, type ClaimCheck, type EvidenceCheck } from './check';
export { FRAMES, FrameKind, FrameSize, plainText, readDrawing, readLook, readScript, repoFont, sourcesOf, wordsNotIn, type DrawnText } from './drawing';
export type { FrameName } from './frames';
export { patchMap, removeFromMap, slugify, type MapPatch } from './edit';
export { Branch, CodeMap, Evidence, QUESTION_MAX, isSafeRelativePath, parseMap, type MapEdge, type MapNode, type ParseResult } from './format';
export { MAX_FILE_BYTES, SECRET_GLOBS, createRepoReader, isSecretPath, type ReadResult, type RepoReader } from './repo';
export { Capture, MAX_IMAGE_BYTES, SCREENS_DIR, capturePaths, checkScreen, readCapture, repoImage, type CapturedElement, type ScreenCheck, type ScreenShow } from './screens';
export { MAX_VALUES, mergeValues, sameValue, valueLines, valuesOf, type Values } from './values';
