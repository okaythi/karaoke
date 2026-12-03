export interface Word {
  word: string;
  start: number;
  end: number;
  /** Explicit false distinguishes an untimed import from a word starting at zero. */
  timed?: boolean;
  /** The editor must preserve an explicitly recorded end when estimating timings. */
  endLocked?: boolean;
  furigana?: string;
  /** Explicit phrase-break space rendered after this token without widening its wipe or shifting furigana. */
  spaceAfter?: boolean;
}

export interface RomajiPiece {
  /** Index into `verse.words` driving this piece's timing and click-to-seek. */
  wordIndex: number;
  /** Romanized syllable or word segment rendered on the main baseline. */
  romaji: string;
  /** Original Japanese characters rendered centered above the romaji word (omitted for Latin words). */
  japanese?: string;
  /** Optional `[startRatio, endRatio]` within `verse.words[wordIndex]` when a single timed kanji token spans two lexical romaji words. */
  slice?: [number, number];
}

export interface RomajiWordGroup {
  pieces: RomajiPiece[];
  /** Contextual English gloss for this lexical word group, shown on hover when enabled. */
  gloss?: string;
}

export interface Verse {
  verseStart: number;
  verseEnd: number;
  speaker?: string;
  /** Shared words with identical timing; independent vocals remain separate verses. */
  speakers?: string[];
  translation?: string;
  romaji?: RomajiWordGroup[];
  words: Word[];
}

export interface LyricPart {
  id: string;
  name: string;
  color: string;
}

export interface SupportItem {
  itemName: string;
  itemLink: string;
}

export interface VoiceTrackSpec {
  id: string;
  label: string;
  /** Compact uppercase label rendered on the transport button (defaults to label). */
  shortLabel?: string;
  /** R2 object key or root-relative/absolute URL for the isolated voice audio track. */
  file: string;
  /** Optional accent color matching the singer's lyric part. */
  color?: string;
  /** Optional playback offset in seconds relative to video.currentTime (default 0). */
  offset?: number;
}

export interface VoiceTrack extends VoiceTrackSpec {
  shortLabel: string;
  url: string;
}

export type SongLayoutMode = 'standard' | 'letterbox';
export type SongAccessMode = 'public' | 'protected';

export interface SongMetadata {
  id: string;
  videoFile: string;
  /** Instrumental piece whose primary content is its synchronized score. */
  scoreOnly?: boolean;
  /** Explicit stage layout override (e.g. 'letterbox' for duet bars inside the video frame). */
  layoutMode?: SongLayoutMode;
  /** Access tier for media and score delivery. */
  access?: SongAccessMode;
  title: string;
  artist: string;
  language?: string;
  itunesArtist?: string;
  itunesTrack?: string;
  itunesCountry?: string;
  sortTitle?: string;
  coverUrl?: string;
  globalOffset: number;
  hasTranslation: boolean;
  isDialect: boolean;
  hasRomaji?: boolean;
  hasGloss?: boolean;
  /** Monotonic revision so newer bundled timings supersede older R2 live overlays, while subsequent Studio saves supersede bundled. */
  timingRevision?: number;
  instrumentalFile?: string;
  voiceTracks?: VoiceTrackSpec[];
  support?: boolean | SupportItem[];
  supportItems?: SupportItem[];
  shareCode?: string;
}

export interface SongLyricFile extends SongMetadata {
  parts?: LyricPart[];
  lyricsData: Verse[];
}

export interface SongCatalogItem extends SongMetadata {
  isOnR2: boolean;
  hasLyrics: boolean;
  /** Whether R2 holds a live lyric overlay; undefined when R2 could not be listed. */
  hasLiveLyrics?: boolean;
  videoUrl: string;
  instrumentalUrl?: string | null;
  voiceTracks?: VoiceTrack[];
}

export type SaveLyricsPayload = Omit<SongMetadata, 'hasTranslation' | 'isDialect'> & {
  hasTranslation?: boolean;
  isDialect?: boolean;
  parts?: LyricPart[];
  lyricsData: Verse[];
};

export interface R2VideoItem {
  key: string;
  size?: number;
  uploaded?: string;
}
