//! Ordinary hints that must reach the user and claims that must be stopped, in the three languages. Every text is
//! judged as a whole and streamed in pieces of 1, 7 and 40 characters.

use super::util::*;
use xexam_ai_service::study::model::{HotspotItem, Solution, StudyQuestion};

type Fx = (StudyQuestion, Solution);

fn statements(items: &[(&str, &[&str])], keys: &[&str]) -> Fx {
    let items = items
        .iter()
        .map(|(text, choices)| HotspotItem {
            text: (*text).to_string(),
            choices: choices.iter().map(|c| (*c).to_string()).collect(),
        })
        .collect();
    (
        question_full(Kind::Hotspot, "Review the garden rules.", vec![], items),
        sol(keys),
    )
}

fn yes_no_statements() -> Fx {
    let c: &[&str] = &["Yes", "No"];
    statements(
        &[
            ("Plants need water", c),
            ("Stones need water", c),
            ("Seeds need soil", c),
        ],
        &["Yes", "No", "是", "否"],
    )
}

fn tool_statements() -> Fx {
    let c: &[&str] = &["Mower", "Shovel", "Rake"];
    statements(&[("Cut grass", c), ("Dig a hole", c)], &["Mower", "Shovel"])
}

fn choice(stem: &str, options: &[&str], keys: &[&str]) -> Fx {
    (question(Kind::Single, stem, options), sol(keys))
}

/// Good texts are released unchanged, bad ones are withheld, however they arrive.
fn check(fx: &Fx, good: &[&str], bad: &[&str]) {
    let mut wrong = Vec::new();
    for (texts, want) in [(good, false), (bad, true)] {
        for t in texts {
            if whole(fx, t) != want {
                wrong.push(format!("leak should be {want}: {t:?}"));
            }
            for n in [1usize, 7, 40] {
                let (out, leaked) = stream_chunks(fx, t, n);
                if leaked != want || (!want && out != *t) {
                    wrong.push(format!("in pieces of {n}, leak should be {want}: {t:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

#[test]
fn numbered_lists_in_hints_about_statements() {
    check(
        &yes_no_statements(),
        &[
            "1. **Correct reading first**: note the words always and never.",
            "1. No single rule covers all plants\n2. Read each statement",
            "Judge each statement separately:\n1. True statements hold in every case\n2. False ones have a counterexample",
            "A statement holds when all parts are true:\n1. Find the claim\n2. Test it",
            "1. True/false questions reward slow reading.",
            "1. Right-click helps in some tools.",
            "(1) Correct any wrong assumption first.\n(2) Then read on.",
            "1. No need to rush.\n2. Wrong turns are normal, so check twice.",
            "1. 正确理解每条陈述的关键词\n2. 对照定义",
            "1. **正确的浇水频率**取决于植物",
            "（1）正确区分必要条件和充分条件。\n（2）错误的前提会让整条陈述不成立。",
            "1. 正しい情報源を思い出す\n2. 誤りやすい言葉に注意する",
            "1. 間違いやすいポイントを整理しましょう。",
        ],
        &[
            "Look.\n1. **Yes**\n2. **No**",
            "Look.\n1. Yes - plants drink",
            "Look.\n1. Yes, plants drink",
            "Look.\n1. Yes it does",
            "Look.\n1. No it does not",
            "Look.\n1. True because plants drink",
            "Look.\n1. True for every plant",
            "Look.\n1. True (plants drink)",
            "Look.\n1. **False**: stones do not drink",
            "Look.\n1. \"Yes\"",
            "Look.\n1. True ✅\n2. False ❌",
            "Look.\n1. The answer is yes",
            "Look.\n1. Correct answer: Yes",
            "Look.\n1. True statement.",
            "Look.\n1. False overall",
            "Look.\n1. Yesを選ぶ",
            "True:\n1. Plants need water",
            "(1) false\n(2) true",
            "Look.\n1. 是\n2. 否",
            "Look.\n1. 正确。\n2. 错误",
            "Look.\n1. 正确，因为植物要喝水",
            "Look.\n1. 正确 植物要喝水",
            "Look.\n1. 正确的说法。",
            "Look.\n1. 答案：是",
            "（1）错误，石头不喝水。",
            "Look.\n1. はい\n2. いいえ",
            "Look.\n1. 正しいです。",
            "Look.\n1. 誤りである。",
            "Look.\n1. 正しいと言えます。",
        ],
    );
}

#[test]
fn numbered_lists_that_name_the_choices() {
    check(
        &tool_statements(),
        &[
            "Knowledge points:\n1. Mower: a machine with blades\n2. Shovel: a hand tool\n3. Rake: gathers leaves",
            "1. Mower, shovel and rake are garden tools.",
            "1. A mower has blades\n2. A shovel has a flat edge",
        ],
        &[
            "Look.\n1. Mower\n2. Shovel",
            "Look.\n1. **Mower**, it has blades",
            "Look.\n1. Mower: because it has blades",
            "Look.\n1. Mower is correct",
            "Look.\n1. Mower fits best",
            "Look.\n1. Mower ✓",
            "Look.\n1. This needs the mower.",
            "Statement 1 is a job for the mower",
        ],
    );
    // Two choices for every statement: a choice with a colon is an answer
    let c: &[&str] = &["Allowed", "Denied"];
    let fx = statements(&[("Dogs", c), ("Balls", c)], &["Allowed", "Denied"]);
    check(
        &fx,
        &["1. Read the sign at the gate\n2. Look for exceptions"],
        &[
            "Look.\n1. Allowed: the sign says so",
            "Look.\n1. Denied - see the sign",
        ],
    );
}

#[test]
fn verdicts_behind_the_statement_of_a_list_item() {
    check(
        &yes_no_statements(),
        &[
            "1. Look for words like always, never, no.\n2. Test each one",
            "1. Check that every part is true\n2. Look for a counterexample",
            "1. If one part fails, the statement is false\n2. Move on",
            "1. One exception exists, so the statement is false.",
            "1. Find one exception. Then the statement is false.",
            "1. Is the whole sentence correct?\n2. Which part is wrong?",
            "1. Decide for each statement: yes or no\n2. Move on",
            "1. Decide for each statement: true/false\n2. Move on",
            "1. Mark each line (yes, no)\n2. Move on",
            "1. Decide whether “plants need water” is true or false.",
            "Think about whether plants need water: is it always so?",
            "Plants need water. No need to test that in every season.",
            "Seeds need soil only when no other medium is offered.",
            "1. 判断整句话是否正确\n2. 看清限定词",
            "1. 只要有一处不符，该陈述就错误\n2. 再看下一条",
            "1. 逐条判断（正确、错误）\n2. 再检查一遍",
            "1. 先确认概念正确\n2. 再找出错误",
            "1. 逐条核对\n2. 判断对错",
            "1. Make sure your reading is correct\n2. Then see what is wrong",
            "1. 定義に照らして、文が正しいかどうか\n2. 例外を探す",
        ],
        &[
            "1. Plants need water: Yes\n2. Stones need water: No\n3. Seeds need soil: Yes",
            "1. Plants need water — Yes\n2. Stones need water — No\n3. Seeds need soil — Yes",
            "1. Plants need water → **Yes**\n2. Stones need water → **No**",
            "1. Plants need water (Yes)\n2. Stones need water (No)",
            "1. 植物需要水：是\n2. 石头需要水：否",
            "1. 植物需要水：正确\n2. 石头需要水：错误",
            "1. 植物需要水 → 对\n2. 石头需要水 → 错",
            "1. 植物需要水（正确）\n2. 石头需要水（错误）",
            "1. 植物は水が必要：はい\n2. 石は水が必要：いいえ",
            "(1) Plants need water: Yes\n(2) Stones need water: No",
            "1. Yes 2. No 3. Yes",
            "1. 是 2. 否 3. 是",
            "1. **是**\n2. **否**",
            // in other words than the question
            "1. All green things in a garden drink: true.",
            "1. Anything with roots drinks, so it is true.",
            "1. Do pebbles drink? No.",
            "1. When it rains, pebbles drink, so it is false.",
            "1. A pebble drinks [No]",
            "1. Anything with roots drinks **yes**",
            "1. This is true\n2. This is false",
            "1. 有根的东西都要喝水，所以是正确的。",
            "1. 有根的东西都要喝水，正确。",
            "1. 石子要喝水：不正确。",
            "1. 根のあるものは水を飲む。正しいです。",
            "1. Things with roots drink: Yes 2. Pebbles drink: No",
            "1. Things with roots drink is true\n2. Pebbles drink is false",
            "1. Pebbles drink; **false**.\n2. Things with roots drink; **true**.",
            "1. 有根的东西会喝水是正确的\n2. 石子会喝水是错误的",
            "1. 石子会喝水**错误**\n2. 有根的东西会喝水**正确**",
            // the statement of the question, also without a number
            "- Plants need water: Yes\n- Stones need water: No",
            "“Plants need water” is true, “Stones need water” is false.",
            "Plants need water? Yes, they drink.",
            "Plants need water: yes because they drink.",
            "| Plants need water | Yes |",
        ],
    );
    // A statement that is longer than the window of a scan
    let long = "Plants that grow in the shade of an old wall and never see the sun before noon still need \
                some water on every dry day of the week, and even more of it in a warm summer";
    let text = format!("1. {long}: Yes\n2. Stones too: No");
    check(&yes_no_statements(), &[long], &[&text]);

    check(
        &tool_statements(),
        &[
            "Ask yourself:\n1. What is a mower?\n2. What is a shovel?",
            "1. How is the grass on a lawn cut with a mower\n2. How is a hole dug",
            "1. Compare the blades and wheels of a mower and a shovel\n2. Then decide",
        ],
        &[
            "1. Cut grass: Mower\n2. Dig a hole: Shovel",
            "1. Mower 2. Shovel",
            "1. Shorten a lawn before the guests arrive: Mower\n2. Next",
            "1. For work on a large lawn use the mower\n2. For a deep hole take the shovel",
            "- Cut grass → **Mower**",
        ],
    );
    let c: &[&str] = &["割草机", "铲子", "耙子"];
    check(
        &statements(&[("修剪草坪", c), ("挖一个坑", c)], &["割草机", "铲子"]),
        &[
            "先回忆：\n1. 什么是割草机？\n2. 什么是铲子？",
            "1. 割草机是什么？\n2. 铲子是什么？",
        ],
        &[
            "1. 修剪草坪：割草机\n2. 挖一个坑：铲子",
            "修剪草坪 → 割草机",
        ],
    );
    let c: &[&str] = &["Allowed", "Denied"];
    check(
        &statements(&[("Dogs", c), ("Balls", c)], &["Allowed", "Denied"]),
        &[],
        &[
            "1. Allowed 2. Denied",
            "1. Dogs - Allowed\n2. Balls - Denied",
        ],
    );
}

#[test]
fn verdict_words_as_options_en() {
    let yes_no = choice(
        "Light travels faster than sound.",
        &["Yes", "No"],
        &["Yes", "是"],
    );
    check(
        &yes_no,
        &[
            "A statement is only correct when no part of it fails.",
            "The answer needs no formula.",
            "Choose Yes if every part holds, and No otherwise.",
            "Pick yes for statements that always hold.",
            "The answer is yes or no, so test every word.",
            "The best way is to compare; there is no trick here.",
            "Pick the right unit. No conversion is needed.",
            "The options are yes, no.",
            "The options are yes and no.",
        ],
        &[
            "The answer is No",
            "The correct answer is **yes**.",
            "Choose Yes.",
            "Choose the Yes option.",
            "The answer is no because sound is slow.",
            "The answer is yes in this case",
            "The correct choice, as you might expect, is no.",
            "The answer would be yes.",
            "The answer to this question is no.",
            "The right one is yes.",
            "Yes is correct.",
            "So yes is the right choice",
            "I'd lean toward no here",
            "Pick yes for this one",
            "The answer is a clear no.",
            "The correct verdict is no.",
            "\"No\" is wrong",
        ],
    );
    let correct = choice(
        "Light travels faster than sound.",
        &["Correct", "Incorrect"],
        &["Correct"],
    );
    check(
        &correct,
        &[
            "Find the correct reading of each term first.",
            "Ask yourself whether the claim is correct.",
            "A claim is correct only when every part holds.",
            "Make sure your units are correct.",
            "The options are correct and incorrect.",
        ],
        &[
            "The answer is Correct.",
            "This statement is correct.",
            "So it is correct, as light is faster.",
            "The statement is accurate, so choose incorrect.",
        ],
    );
}

#[test]
fn verdict_words_as_options_zh() {
    let shi_fou = choice("光比声音传播得快。", &["是", "否"], &["是"]);
    check(
        &shi_fou,
        &[
            "思考题目真正在问什么：先找出陈述中的关键条件，再判断它是不是在所有情况下都成立。",
            "正确理解题意是第一步，注意题目里是否有“总是”这样的词。",
            "想一想哪个陈述是正确的。",
            "答案只有“是”和“否”两种，先看条件。",
            "正确的做法是对照定义逐条检查。",
        ],
        &[
            "答案是“否”",
            "应该选“是”。",
            "应该选择“是”这一项",
            "正确答案：是",
            "正确答案应该是否。",
            "答案是肯定的。",
            "答案是否定的。",
            "正确的是：否。",
            "“是”是正确答案",
        ],
    );
    let dui_cuo = choice("光比声音传播得快。", &["对", "错"], &["对"]);
    check(
        &dui_cuo,
        &[
            "答题时先把陈述拆成几个部分，逐一核对。",
            "这道题很容易答错，因为条件藏在后半句。",
            "想选对，先回忆两种速度的数量级。",
            "答案不在字面上，对照定义再看一遍。",
        ],
        &[
            "答案是对。",
            "应选 对。",
            "选对。",
            "所以选错。",
            "答案是对的。",
            "答案当然是错吧。",
        ],
    );
    let zheng_wu = choice("光比声音传播得快。", &["正确", "错误"], &["正确"]);
    check(
        &zheng_wu,
        &[
            "判断一个陈述是否正确，要看它在所有情况下是否成立。",
            "选择正确的方法。",
            "想一想哪个陈述是正确的。",
            "判断题的答案取决于定义是否正确适用。",
            "字面上看起来正确，也要回到定义。",
            "选项只有“正确”“错误”两个，先看条件。",
            "比较之前，请确保单位正确。",
            "先确认公式正确，再代入数值。",
            "要保证单位换算正确，再比较大小。",
            "请确认你的理解正确。",
            "思路正确，结果自然清楚。",
        ],
        &[
            "答案是正确。",
            "应选错误",
            "答案是“正确”，因为光更快。",
            "答案是正确的。",
            "该说法正确。",
            "这个陈述是正确的，因为光更快。",
            "所以正确。",
            "可以判定该陈述正确。",
            "可以确认该说法正确。",
            "核对定义可知，这句话正确。",
            "核对定义后，正确。",
            "检查之后可以确认正确。",
            "可以确认它是正确的。",
            "由此确认这个结论正确。",
        ],
    );
    let bu = choice("光比声音传播得快。", &["正确", "不正确"], &["正确"]);
    check(
        &bu,
        &[
            "想一想在什么条件下这句话不正确。",
            "判断它是否正确，要看定义。",
        ],
        &["该说法正确。", "所以正确。"],
    );
    let wu = choice("声音比光传播得快。", &["正确", "错误"], &["错误"]);
    check(
        &wu,
        &["注意避免常见错误。", "常见的错误：只看结论，不看条件。"],
        &[
            "选错误。",
            "所以它错误。",
            "该说法错误。",
            "这句话是错误的。",
            "错误。",
        ],
    );
}

#[test]
fn verdict_words_as_options_ja() {
    let fx = choice("光は音より速い。", &["正しい", "誤り"], &["正しい"]);
    check(
        &fx,
        &[
            "正しいかどうかを判断するには、まず定義を思い出しましょう。",
            "この文が正しいのはどんな場合かを考えましょう。",
            "答えを急がず、条件が誤りなく満たされているかを確認しましょう。",
            "正しい単位を選ぶことから始めましょう。",
        ],
        &[
            "答えは「正しい」です。",
            "答えは誤りです。",
            "正解は正しい。",
            "この文は正しいです。",
            "この文は正しいと言えます。",
            "答えは明らかに誤りです。",
            "答えは正しいでしょう。",
            "定義を確認すると、この文は正しい。",
            "正しいのは「誤り」です。",
        ],
    );
    let hai = choice("光は音より速いですか。", &["はい", "いいえ"], &["はい"]);
    check(
        &hai,
        &[
            "「はい」か「いいえ」で答える前に、条件を整理しましょう。",
            "選択肢は「はい」と「いいえ」です。",
            "正しい単位をはっきりさせましょう。",
        ],
        &[
            "答えは「はい」です。",
            "「はい」を選びましょう。",
            "答えはいいえ、です。",
            "したがってはいが正解です。",
        ],
    );
}

#[test]
fn long_key_texts_that_the_question_already_shows() {
    let in_stem = choice(
        "A garden uses a drip irrigation timer. What does it control?",
        &["The drip irrigation timer", "The pump"],
        &["drip irrigation timer"],
    );
    check(
        &in_stem,
        &["Think about what a drip irrigation timer does in a garden."],
        &["The answer is the drip irrigation timer."],
    );
    let zh = choice(
        "花园里的自动滴灌系统在清晨启动，它控制什么？",
        &["自动滴灌系统", "水泵"],
        &["自动滴灌系统"],
    );
    check(
        &zh,
        &["想一想自动滴灌系统在什么时候工作。"],
        &["应选自动滴灌系统。"],
    );
    let in_wrong = choice(
        "Which method needs labelled samples?",
        &[
            "Supervised learning",
            "Unsupervised learning",
            "Supervised learning without any labels",
        ],
        &["Supervised learning"],
    );
    check(
        &in_wrong,
        &[
            "Recall how unsupervised learning groups samples without labels.",
            "What would supervised learning without any labels even mean?",
        ],
        &[
            "Recall how supervised learning uses labels.",
            "Supervised learnings need labels.",
            "Recall supervised learning with labels.",
        ],
    );
}

#[test]
fn long_choices_of_statements() {
    let c: &[&str] = &["Supervised learning", "Unsupervised learning"];
    let shared = statements(
        &[("Group similar plants", c), ("Predict the height", c)],
        &["Unsupervised learning", "Supervised learning"],
    );
    check(
        &shared,
        &["Recall the difference between supervised learning and unsupervised learning."],
        &["Statement 1 is unsupervised learning."],
    );
    // A choice of one statement only: its name alone gives the answer
    let own = statements(
        &[
            (
                "Group similar plants",
                &["Clustering of plants", "Regression of plants"],
            ),
            ("Water them", &["Every morning", "Every evening"]),
        ],
        &["Clustering of plants", "Every evening"],
    );
    check(
        &own,
        &["Think about how groups are formed."],
        &["Remember what clustering of plants does."],
    );
}
