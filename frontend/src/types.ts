export interface GradeOption {
  id: string;
  label: string;
  grade: string;
  publisher: string;
  /** 學年度_學期, e.g. "115_1" */
  term: string;
  /** e.g. "115上學期" */
  term_label: string;
}

export interface GradesResponse {
  grades: GradeOption[];
}

export interface Lesson {
  lesson_number: number;
  title: string;
  character_count: number;
  characters: string[];
  /** 有錯字候選、真的考得到的字（characters 的子集合） */
  practice_characters?: string[];
}

export interface LessonsResponse {
  semester: string;
  grade: string;
  publisher: string;
  total_lessons: number;
  midterm_range: [number, number];
  final_range: [number, number];
  lessons: Lesson[];
}

export interface WrongChar {
  position: number;
  wrong_char: string;
  correct_char: string;
  lesson: number;
  lesson_title: string;
  word: string;
}

export interface ArticleResponse {
  original_text: string;
  display_text: string;
  wrong_chars: WrongChar[];
  total_wrong: number;
  zhuyin: string[];
}

export interface RecognizeResponse {
  recognized_char: string;
  is_correct: boolean;
  confidence: number;
}

/** home 是關卡地圖；book 是選課本 */
export type AppStage = "home" | "book" | "practice" | "result" | "dashboard" | "stampbook";
export type PracticeMode = "sentence" | "article";
