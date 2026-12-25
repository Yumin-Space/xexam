//! Every keyword list of the guard (spec 5.8). Each entry is exercised by a
//! positive test in `tests/lists.rs`, which iterates these constants; adding
//! an entry therefore adds a test case, and the tests also pin the lengths.

/// Words that introduce a claim about an option ("the answer is ...").
pub const LEADS: &[&str] = &[
    // en
    "answer",
    "answers",
    "correct",
    "right",
    "best",
    "choose",
    "chose",
    "select",
    "pick",
    "go with",
    "go for",
    "lean toward",
    "lean towards",
    "rule out",
    "ruled out",
    "eliminate",
    "option",
    "options",
    "choice",
    "→",
    "=>",
    "⇒",
    // zh
    "答案",
    "正确",
    "应选",
    "应该选",
    "选择",
    "选",
    "排除",
    "选项",
    "答",
    // ja
    "正解",
    "答え",
    "正しい",
    "選択肢",
    "除外",
    "選ぶ",
    "選んで",
    "選び",
];

/// Words that follow an option and pass a verdict on it.
pub const TRAILS: &[&str] = &[
    // en
    "is correct",
    "is right",
    "is the answer",
    "is the correct",
    "is the best",
    "is wrong",
    "is incorrect",
    "is not",
    "isn't",
    "is false",
    "is true",
    "is a distractor",
    "can be ruled out",
    "can be eliminated",
    "should be chosen",
    "is the right",
    "is the one",
    "is your answer",
    "is accurate",
    "are correct",
    "are right",
    "are the right",
    "are the answers",
    "are the correct",
    "are wrong",
    "are incorrect",
    // zh
    "正确",
    "是对的",
    "是错的",
    "错误",
    "不对",
    "是答案",
    "才是答案",
    "不是",
    "可以排除",
    "可排除",
    "不正确",
    "不符合",
    "是正确",
    "才是正确",
    "就是正确",
    "是正确答案",
    "就是答案",
    // ja
    "が正解",
    "は正解",
    "が正しい",
    "は正しい",
    "は誤り",
    "は間違い",
    "を選",
    "ではない",
    "は違う",
    "を除外",
    "が適切",
    "は不適切",
];

/// English ordinals for option references; `last` is the final option.
pub const ORDINALS_EN: &[&str] = &[
    "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth",
];

/// English ordinals for hotspot statement references (`the third statement`).
pub const ORDINALS_EN_10: &[&str] = &[
    "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
];

/// Words that must follow an English ordinal within two words.
pub const ORDINAL_NOUNS: &[&str] = &[
    "option", "choice", "answer", "one", "options", "choices", "answers", "ones",
];

/// Nouns after `the <ordinal>` that make it a statement reference.
pub const ITEM_NOUNS: &[&str] = &["statement", "item", "one"];

/// Multi-character truth words (claim words, W).
pub const TRUTH_WORDS: &[&str] = &[
    // en
    "true",
    "false",
    "yes",
    "no",
    "correct",
    "incorrect",
    "right",
    "wrong",
    "accurate",
    "inaccurate",
    // zh
    "正确",
    "错误",
    "是对的",
    "是错的",
    "对的",
    "错的",
    "不对",
    "成立",
    "不成立",
    "为真",
    "为假",
    // ja
    "はい",
    "いいえ",
    "正しい",
    "誤り",
    "間違い",
    "正解",
    "不正解",
];

/// Single-character CJK truth words; they count only in a clause position.
pub const SINGLE_TRUTH: &[char] = &['是', '否', '对', '错'];

/// Characters that make a single-character CJK claim word a claim when they
/// directly precede it.
pub const SINGLE_PRECEDERS: &[char] = &['选', '答', '为', '填', ':'];

/// Characters that end a clause (a single-character claim word followed by one
/// of them, or by a line end, is a claim).
pub const CLAUSE_ENDS: &[char] = &['。', ',', '、', ';', '.', '!', '?', ')'];

/// Connector words allowed between an item reference and a claim word.
pub const CONNECTOR_WORDS: &[&str] = &[
    "is",
    "are",
    "should be",
    "the answer is",
    "choose",
    "select",
    "是",
    "应",
    "应该",
    "选",
    "答",
    "为",
    "填",
    "は",
    "が",
    "を",
    "で",
    "の答えは",
    // en: prepositions and fillers (hedges, negations) of a verdict
    "answer",
    "correct answer",
    "right answer",
    "for",
    "on",
    "about",
    "re",
    "of",
    "as",
    "the",
    "not",
    "isn't",
    "aren't",
    "actually",
    "definitely",
    "also",
    "certainly",
    "really",
    "clearly",
    "obviously",
    "surely",
    "probably",
    "simply",
    "answered",
    "marked",
    "holds",
    "hold",
    "so",
    "then",
    "be",
    // zh
    "说法",
    "陈述",
    "对于",
    "关于",
    "答案",
    "正确答案",
    "显然",
    "当然",
    "就",
    // ja
    "答え",
    "について",
    "に関して",
    "に対して",
    "には",
    "では",
    "明らかに",
    "おそらく",
];

/// Truth words that say yes; the other ones of [`TRUTH_WORDS`] / [`SINGLE_TRUTH`] say no.
pub const TRUTH_YES: &[&str] = &[
    "true",
    "yes",
    "correct",
    "right",
    "accurate",
    "正确",
    "是对的",
    "对的",
    "成立",
    "为真",
    "はい",
    "正しい",
    "正解",
    "是",
    "对",
];
/// Other names of yes / no as an answer; checked like the option texts when an option is a verdict word.
pub const YES_NO_NAMES: &[&str] = &["肯定", "否定"];
/// Verdict words that are never a part of an ordinary sentence.
pub const PLAIN_ANSWERS: &[&str] = &["yes", "no", "はい", "いいえ"];
/// Verdict words that are also everyday nouns or adverbs ("a common mistake", "what goes wrong").
pub const NOUN_VERDICTS: &[&str] = &["错误", "誤り", "間違い", "right", "wrong"];

/// Endings between a claim word and the end of its clause.
pub const CLAIM_TAILS: &[&str] = &[
    "的",
    "的说法",
    "的陈述",
    "的描述",
    "です",
    "でした",
    "だ",
    "である",
    "といえる",
    "と言える",
    "といえます",
    "と言えます",
    "となります",
    "になります",
    " statement",
    "吧",
    "でしょう",
    "だろう",
    "と思います",
    "だと思います",
];
/// Words that give the reason of the claim right before them.
pub const CLAIM_REASONS: &[&str] = &[
    "because",
    "since",
    "as",
    "因为",
    "因為",
    "由于",
    "なぜなら",
    "ので",
    "ため",
];
/// Words after a verdict word that keep it a whole answer ("yes in this case").
pub const CLAIM_FOLLOWERS: &[&str] = &[
    "for", "in", "here", "by", "due", "given", "under", "overall", "always", "so",
];
/// Words after `for` that speak of statements in general ("choose yes for statements that ...").
pub const GENERAL_FOR: &[&str] = &[
    "statements",
    "claims",
    "sentences",
    "every",
    "each",
    "any",
    "all",
    "those",
    "a",
    "an",
];
/// Leads that choose an answer; what follows may go on ("pick no for this one").
pub const VERB_LEADS: &[&str] = &[
    "go with",
    "go for",
    "lean toward",
    "lean towards",
    "pick",
    "choose",
    "chose",
    "select",
];
/// Words after `no` that make it an answer ("no it does not").
pub const NO_FOLLOWERS: &[&str] = &["it", "they", "this", "that", "these", "you"];
/// Words after `yes` that make it a part of a rule ("choose yes if ...").
pub const YES_CONDITIONS: &[&str] = &[
    "if", "when", "only", "or", "and", "unless", "to", "means", "versus", "vs",
];
/// Words before a claim that make it a conclusion.
pub const CONCLUSION_WORDS: &[&str] = &[
    "so",
    "thus",
    "hence",
    "therefore",
    "then",
    "所以",
    "因此",
    "故",
    "于是",
    "应",
    "请",
    "就",
    "したがって",
    "よって",
    "だから",
    "つまり",
];
/// Leads that also describe other things ("the correct reading").
pub const ADJECTIVE_LEADS: &[&str] = &["correct", "right", "best", "正确", "正しい"];
/// What follows an adjective lead that stands for the answer ("the right one", "正确的是").
pub const ADJECTIVE_HEADS: &[&str] = &[
    " one",
    "的",
    "のは",
    "なのは",
    " response",
    " verdict",
    " reply",
    " judgement",
    " judgment",
    " conclusion",
];
/// Linking verbs that tie a verdict word to a lead further away.
pub const LINKING: &[&str] = &[
    "is",
    "be",
    "'s",
    "say",
    "says",
    "are",
    ":",
    "是",
    "为",
    "选",
    "填",
    "は",
    "が",
    "equals",
    "倾向于",
];
/// Words between a lead and a verdict word that make the sentence a question or a condition.
pub const GAP_CONDITIONS: &[&str] = &[
    "whether",
    "if",
    "when",
    "unless",
    "or",
    "every",
    "each",
    "that",
    "which",
    "what",
    "是否",
    "是不是",
    "如果",
    "若",
    "只要",
    "只有",
    "哪",
    "什么",
    "每",
    "还是",
    "かどうか",
    "もし",
    "なら",
    "とき",
    "場合",
    "どの",
];
/// Nouns and verbs right after a verdict word that name it as an option.
pub const AFTER_OPTION_CJK: &[&str] = &[
    "选项",
    "这一项",
    "这个选项",
    "那一项",
    "一项",
    "を選",
    "が正解",
    "が正しい",
    "が適切",
    "の選択肢",
    "のほう",
    "の方",
];
/// Words right before a verdict word that turn it round ("不正确", "not always correct").
pub const NEGATIONS: &[&str] = &[
    "不",
    "不一定",
    "未必",
    "并非",
    "不是",
    "not",
    "not always",
    "才",
];
/// Words of the same sentence that make a verdict word a question or a condition.
pub const CONDITION_WORDS: &[&str] = &[
    "if",
    "whether",
    "when",
    "unless",
    "where",
    "which",
    "what",
    "how",
    "why",
    "every",
    "each",
    "suppose",
    "assume",
    "make sure",
    "是否",
    "是不是",
    "如果",
    "假如",
    "要是",
    "若",
    "只要",
    "只有",
    "哪",
    "什么",
    "怎样",
    "怎么",
    "如何",
    "一个陈述",
    "一个说法",
    "一条陈述",
    "一句话",
    "每",
    "可能",
    "看起来",
    "看似",
    "似乎",
    "假设",
    "どれ",
    "どの",
    "どちら",
    "どんな",
    "何が",
    "もし",
    "なら",
    "とき",
    "場合",
    "れば",
    "すべて",
    "それぞれ",
];
/// Characters before a verdict word searched for one of [`CONDITION_WORDS`]. It fits in the context the streaming
/// check keeps before the window, so a streamed hint is judged like a whole one.
pub const CONDITION_LOOKBACK: usize = 45;
/// What a noun verdict follows as a predicate ("该说法错误").
pub const PREDICATE_LEADS: &[&str] = &[
    "是",
    "为",
    "说法",
    "陈述",
    "描述",
    "表述",
    "命题",
    "这句话",
    "句子",
    "题干",
    "は",
    "が",
    "is",
    "it",
    "statement",
    "claim",
    "sentence",
    "它",
];
/// Words that ask for a check ("请确保单位正确"). What they check is no verdict unless it is the statement itself.
pub const CHECK_WORDS: &[&str] = &["确保", "保证", "确认", "检查", "核对"];
/// What a check word speaks of when the verdict word does pass a verdict ("可以确认该说法正确").
pub const CHECKED_STATEMENTS: &[&str] = &[
    "结论", "判断", "说法", "陈述", "描述", "表述", "命题", "句话", "句子", "题干", "答案", "是",
    "为", "它", "此", "后",
];
/// Nouns of the way to an answer: right before a verdict word they are what it describes ("思路正确").
pub const METHOD_NOUNS: &[&str] = &["思路", "方法", "步骤", "顺序", "方向"];
/// Words between two answers named side by side ("yes and no").
pub const PAIR_WORDS: &[&str] = &[
    "and",
    "or",
    "和",
    "与",
    "或",
    "或者",
    "还是",
    "と",
    "か",
    "または",
];

/// Subjects between the text of a statement and its verdict, besides [`CONNECTOR_WORDS`] ("..., so it is false").
pub const VERDICT_SUBJECTS: &[&str] = &[
    "it",
    "it's",
    "this",
    "that",
    "that's",
    "one",
    "statement",
    "claim",
    "therefore",
    "thus",
    "hence",
    "不",
    "不是",
    "并非",
    "所以",
    "因此",
    "故",
    "它",
    "这",
    "该",
    "这个",
    "这条",
    "这句话",
    "これ",
    "それ",
    "この",
    "文",
    "記述",
    "したがって",
    "よって",
    "だから",
];
/// Marks that set a verdict apart from the statement before it.
pub const VERDICT_MARKS: &[char] = &[
    ':', '-', '–', '—', '→', '⇒', '>', '=', '(', '|', '.', '?', '!', '。',
];
/// Words of a line that make its last clause a rule and no verdict ("if one part fails, the statement is false").
pub const RULE_WORDS: &[&str] = &[
    "if", "when", "once", "unless", "whenever", "then", "如果", "只要", "若", "一旦", "要是", "当",
    "就", "もし", "れば", "たら", "なら", "とき", "場合",
];
/// The same for a single exception ("one exception exists, so the statement is false").
pub const EXCEPTION_WORDS: &[&str] = &["one", "any", "single", "一个", "一处", "任何", "一つ"];
/// After these the last clause is a conclusion, also behind a condition ("When it rains, stones drink, so no").
pub const SO_WORDS: &[&str] = &[
    "so",
    "therefore",
    "thus",
    "hence",
    "所以",
    "因此",
    "故",
    "したがって",
    "よって",
    "だから",
];
/// Words that make a line of a list a question about its choices.
pub const LINE_QUESTIONS: &[&str] = &[
    "whether",
    "if",
    "which",
    "what",
    "how",
    "why",
    "是否",
    "是不是",
    "哪",
    "什么",
    "如何",
    "怎",
    "どの",
    "どう",
    "どれ",
    "どんな",
    "かどうか",
];
/// Longest line of a list, from its number to the verdict at its end.
pub const ITEM_LOOKBACK: usize = 300;
/// End of a statement text that is enough to recognise it.
pub const STATED_TAIL: usize = 24;
/// Shortest statement text that is recognised (non-space / CJK characters).
pub const STATED_MIN_CHARS: usize = 8;
pub const STATED_MIN_CJK: usize = 4;

/// Words after a choice text that match it to the statement.
pub const CHOICE_FITS: &[&str] = &[
    "fits", "matches", "applies", "适合", "合适", "符合", "goes", "here",
];

/// Spelled-out item numbers after `statement` / `item` (value = index + 1).
pub const NUMBER_WORDS_EN: &[&str] = &[
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
];

/// Words that make a sentence a question about a statement, not a verdict.
/// They count when they sit within `QUESTION_LOOKBACK` characters before the
/// reference in the same clause (no sentence end or `, ; :` in between).
pub const QUESTION_WORDS: &[&str] = &[
    "whether",
    "if",
    "or",
    "ask",
    "asks",
    "asked",
    "asking",
    "是否",
    "是不是",
    "还是",
    "如果",
    "或者",
    "询问",
    "かどうか",
    "もし",
    "または",
];

/// Words that follow `or` directly after a claim word and make it a question
/// ("true or false").
pub const QUESTION_AFTER: &[&str] = &["or", "还是", "或者", "または", "もしくは", "かどうか"];

/// Words after the claim word `no` that make it a plain negation ("no need").
pub const NO_NOT_A_VERDICT: &[&str] = &[
    "need", "one", "matter", "more", "longer", "way", "other", "rush", "worry", "problem",
];

/// Connector characters besides the punctuation set.
pub const CONNECTOR_CHARS: &[char] = &[',', '、', '→', '='];

/// Nouns after a bare key letter that make it a reference ("B option",
/// "B 选项"); the English ones are not used after `A` (an article).
pub const LETTER_NOUNS_EN: &[&str] = &["option", "choice", "answer"];
/// CJK nouns after a bare key letter (also used after `A`).
pub const LETTER_NOUNS_CJK: &[&str] = &["选项", "答案", "選択肢", "项"];

/// `punct(n)`: characters skipped between a target and a trail.
pub const PUNCT: &[char] = &[
    ' ', ':', '"', '“', '”', '\'', '‘', '’', '「', '」', '『', '』', '(', ')', '[', ']', '*', '_',
    '`', '-', '–', '—',
];

/// Longest statement of the spec: a gap contains at most this many characters
/// between a lead and its target.
pub const LEAD_GAP: usize = 40;
/// Longest run of punctuation between a target and a trail.
pub const TRAIL_PUNCT: usize = 6;
/// Most punctuation / space / symbol characters between an item reference and
/// a claim word of a tight verdict (connector words are free).
pub const CONNECTOR_MAX: usize = 8;
/// Longest whole gap of a tight verdict. The spec says "at most 8 characters",
/// which would make the 13-character connector `the answer is` unreachable.
pub const CONNECTOR_TOTAL_MAX: usize = 40;
/// Characters before a statement reference searched for a question word.
pub const QUESTION_LOOKBACK: usize = 20;
/// Longest gap of a loose statement verdict.
pub const LOOSE_GAP: usize = 20;
/// Minimum non-space characters of a free-standing quoted key text.
pub const QUOTE_MIN_CHARS: usize = 12;
/// Minimum CJK characters of a free-standing quoted key text.
pub const QUOTE_MIN_CJK: usize = 5;
/// Rule 2b (single / multi): a key text with at least this many non-space
/// characters (or CJK characters) that is in neither the stem nor a wrong option
/// text is a leak anywhere in the hint. Set `BARE_KEY_RULE` to false to turn it off.
pub const BARE_KEY_RULE: bool = true;
pub const BARE_KEY_MIN_CHARS: usize = 3;
pub const BARE_KEY_MIN_CJK: usize = 2;
/// Yes / no style key texts are left to the verdict rules (A9).
pub const BARE_KEY_EXEMPT: &[&str] = &[
    "yes",
    "no",
    "true",
    "false",
    "是",
    "否",
    "对",
    "错",
    "はい",
    "いいえ",
];
/// Option texts up to this many characters are checked as X targets.
pub const X_OPTION_MAX: usize = 120;
/// New normalised characters needed before a scan.
pub const SCAN_EVERY: usize = 32;
/// Extra window characters beyond the hold-back and the pending text.
pub const WINDOW_SLACK: usize = 48;
/// Lower / upper clamp of the hold-back and its margin over the longest text.
pub const HOLD_MIN: usize = 64;
pub const HOLD_MAX: usize = 600;
pub const HOLD_MARGIN: usize = 48;
/// Maximum characters of one hint; the run ends as truncated (one definition, in `limits`).
pub use crate::limits::HINT_MAX_CHARS;

/// Reasoning tags (lowercase; matched on the normalised text, so any letter case and full-width forms count). A leading
/// `<think>…</think>` span is removed by the OpenAI-format provider before the guard sees the text, so a tag here is
/// reasoning that reached the hint and may name the answer: the hint is withheld.
pub const THINK_TAGS: &[&str] = &["<think>", "</think>", "<thinking>", "</thinking>"];
