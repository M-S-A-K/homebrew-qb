/// <reference types="tree-sitter-cli/dsl" />

module.exports = grammar({
  name: "quantbit",

  extras: ($) => [/\s/, $.comment],

  word: ($) => $.identifier,

  conflicts: ($) => [
    [$._cond_expression, $.primary_expression],
    [$._cond_expression, $._expression],
    [$.parameter, $.type, $._primary_no_struct],
    [$.type, $._primary_no_struct],
    [$.parameter, $._primary_no_struct],
    [$._statement, $.primary_expression],
    [$.struct_literal, $._primary_no_struct],
    [$.from_import_statement],
    [$.type, $.tuple_pattern],
  ],

  rules: {
    source_file: ($) => repeat($._item),

    _item: ($) =>
      choice(
        $.attribute,
        $.import_statement,
        $.from_import_statement,
        $.link_declaration,
        $.const_declaration,
        $.function_declaration,
        $.struct_declaration,
        $.class_declaration,
        $.interface_declaration,
        $.trait_declaration,
        $.impl_block,
        $.enum_declaration,
        $.union_declaration,
        $._statement
      ),

    comment: ($) =>
      token(choice(seq("#", /[^\n]*/), seq("//", /[^\n]*/), seq("/*", /[^*]*\*+([^/*][^*]*\*+)*/, "/"))),

    attribute: ($) =>
      prec.right(
        seq(
          "@",
          field("name", $.identifier),
          optional(seq("(", optional(commaSep($.attribute_arg)), ")"))
        )
      ),

    attribute_arg: ($) =>
      choice($.identifier, $.number, $.string, seq($.identifier, "=", choice($.identifier, $.number, $.string))),

    import_statement: ($) =>
      seq(
        "import",
        field("path", $.string),
        optional(seq("as", field("alias", $.identifier)))
      ),

    from_import_statement: ($) =>
      seq(
        "from",
        field("path", $.string),
        "import",
        choice("*", commaSep1($.identifier))
      ),

    link_declaration: ($) =>
      prec.right(
        seq("link", optional($.string), optional($.identifier), optional($.block))
      ),

    const_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "const",
        optional($.type),
        field("name", $.identifier),
        "=",
        field("value", $._expression)
      ),

    function_declaration: ($) =>
      seq(
        repeat(choice("pub", "priv", "async", "comptime")),
        "fn",
        field("name", $.identifier),
        optional($.type_parameters),
        field("parameters", $.parameter_list),
        optional(seq("->", field("return_type", $.type))),
        choice(field("body", $.block), ";")
      ),

    type_parameters: ($) => seq("<", commaSep1($.identifier), ">"),
    type_arguments: ($) => seq("<", commaSep1($.type), ">"),

    parameter_list: ($) => seq("(", optional(commaSep($.parameter)), ")"),

    parameter: ($) =>
      choice(
        seq(
          optional("secret"),
          optional("mut"),
          field("type", $.type),
          field("name", $.identifier),
          optional(seq("=", field("default", $._expression)))
        ),
        seq(
          optional("secret"),
          optional("mut"),
          field("name", $.identifier),
          ":",
          field("type", $.type),
          optional(seq("=", field("default", $._expression)))
        ),
        seq(field("name", choice($.identifier, "self", "this")), optional(seq("=", $._expression)))
      ),

    struct_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        choice("struct", "object"),
        field("name", $.identifier),
        optional($.type_parameters),
        field("body", $.field_block)
      ),

    class_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "class",
        field("name", $.identifier),
        optional($.type_parameters),
        optional(seq("extends", $.type)),
        optional(seq("implements", commaSep1($.type))),
        field("body", $.class_body)
      ),

    interface_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "interface",
        field("name", $.identifier),
        field("body", $.trait_body)
      ),

    trait_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "trait",
        field("name", $.identifier),
        field("body", $.trait_body)
      ),

    impl_block: ($) =>
      seq(
        "impl",
        optional($.type_parameters),
        field("type", $.type),
        optional(seq("for", $.type)),
        field("body", $.class_body)
      ),

    enum_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "enum",
        field("name", $.identifier),
        optional($.type_parameters),
        "{",
        repeat(seq($.enum_variant, optional(choice(",", ";")))),
        "}"
      ),

    union_declaration: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "union",
        field("name", $.identifier),
        optional($.type_parameters),
        "{",
        repeat(seq($.enum_variant, optional(choice(",", ";")))),
        "}"
      ),

    enum_variant: ($) =>
      prec.right(
        seq(
          field("name", $.identifier),
          optional(
            choice(
              seq("(", optional(commaSep(choice($.type, $.field_member))), ")"),
              seq("{", repeat(seq($.field_member, optional(choice(",", ";")))), "}"),
              seq("=", $._expression)
            )
          )
        )
      ),

    field_block: ($) => seq("{", repeat(seq(choice($.attribute, $.field_member, $.function_declaration), optional(choice(",", ";")))), "}"),

    class_body: ($) =>
      seq(
        "{",
        repeat(choice($.attribute, $.function_declaration, seq($.field_member, optional(choice(",", ";"))), $.const_declaration)),
        "}"
      ),

    trait_body: ($) => seq("{", repeat(choice($.attribute, $.function_declaration)), "}"),

    field_member: ($) =>
      seq(
        optional(choice("pub", "priv")),
        optional("secret"),
        optional("mut"),
        choice(
          seq(field("name", $.identifier), ":", field("type", $.type), optional(seq("=", $._expression))),
          seq(field("type", $.type), field("name", $.identifier), optional(seq("=", $._expression)))
        )
      ),

    type: ($) =>
      choice(
        seq(
          choice(
            "int",
            "f64",
            "str",
            "bool",
            "u8",
            "i8",
            "u16",
            "i16",
            "u32",
            "i32",
            "u64",
            "i64",
            "Self",
            "Result",
            "Option",
            $.identifier
          ),
          optional($.type_arguments)
        ),
        seq("[", $.type, optional(seq(";", $.number)), "]"),
        seq("(", commaSep($.type), ")")
      ),

    block: ($) => seq("{", repeat($._statement), "}"),

    _statement: ($) =>
      choice(
        $.let_statement,
        $.return_statement,
        $.if_statement,
        $.while_statement,
        $.for_statement,
        $.loop_statement,
        $.do_while_statement,
        $.match_statement,
        $.switch_statement,
        $.defer_statement,
        $.clog_statement,
        $.asm_statement,
        $.break_statement,
        $.continue_statement,
        $.expression_statement,
        $.block,
        ";"
      ),

    let_statement: ($) =>
      seq(
        optional(choice("pub", "priv")),
        "let",
        repeat(choice("secret", "mut")),
        optional($.type),
        field("name", choice($.identifier, $.tuple_pattern)),
        optional(seq(":", $.type)),
        "=",
        field("value", $._expression)
      ),

    tuple_pattern: ($) => seq("(", commaSep1($.identifier), ")"),

    return_statement: ($) => prec.right(seq("return", optional($._expression))),
    break_statement: ($) => "break",
    continue_statement: ($) => "continue",
    defer_statement: ($) => seq("defer", choice($.block, $._expression)),
    clog_statement: ($) => prec.right(seq("clog", $._expression)),

    asm_statement: ($) =>
      seq("asm", optional($.string), choice($.block, seq("(", optional(commaSep($._expression)), ")"))),

    if_statement: ($) =>
      prec.right(
        seq(
          "if",
          optional(seq("let", $.pattern, "=")),
          field("condition", $._cond_expression),
          field("consequence", $.block),
          optional(seq("else", field("alternative", choice($.if_statement, $.block))))
        )
      ),

    while_statement: ($) => seq("while", field("condition", $._cond_expression), field("body", $.block)),

    loop_statement: ($) => seq("loop", field("body", $.block)),

    do_while_statement: ($) =>
      seq("do", field("body", $.block), "while", field("condition", $._cond_expression)),

    for_statement: ($) =>
      seq(
        "for",
        commaSep1($.identifier),
        "in",
        field("iterator", $._cond_expression),
        field("body", $.block)
      ),

    match_statement: ($) =>
      seq("match", field("value", $._cond_expression), "{", repeat($.match_arm), "}"),

    match_arm: ($) =>
      seq(
        $.pattern,
        "=>",
        choice($.block, $._expression),
        optional(choice(",", ";"))
      ),

    switch_statement: ($) =>
      seq("switch", field("value", $._expression), "{", repeat(choice($.case_clause, $.default_clause)), "}"),

    case_clause: ($) => seq("case", commaSep1($._expression), ":", repeat($._statement)),
    default_clause: ($) => seq("default", ":", repeat($._statement)),

    pattern: ($) =>
      choice(
        $.identifier,
        $.number,
        $.string,
        $.boolean,
        "_",
        seq($.identifier, optional(seq("::", $.identifier)), optional(seq("(", optional(commaSep($.pattern)), ")")))
      ),

    expression_statement: ($) => $._expression,

    _cond_expression: ($) =>
      choice(
        $.binary_expression,
        $.unary_expression,
        $.range_expression,
        $.postfix_expression,
        $._primary_no_struct
      ),

    _expression: ($) =>
      choice(
        $.assignment_expression,
        $.pipe_expression,
        $.binary_expression,
        $.unary_expression,
        $.range_expression,
        $.lambda_expression,
        $.postfix_expression,
        $.primary_expression
      ),

    assignment_expression: ($) =>
      prec.right(
        1,
        seq(
          field("left", $._expression),
          choice("=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="),
          field("right", $._expression)
        )
      ),

    pipe_expression: ($) => prec.left(2, seq($._expression, "|>", $._expression)),

    range_expression: ($) => prec.left(3, seq($._expression, choice("..", "..="), $._expression)),

    binary_expression: ($) =>
      choice(
        prec.left(4, seq($._expression, "||", $._expression)),
        prec.left(5, seq($._expression, "&&", $._expression)),
        prec.left(6, seq($._expression, "|", $._expression)),
        prec.left(7, seq($._expression, "^", $._expression)),
        prec.left(8, seq($._expression, "&", $._expression)),
        prec.left(9, seq($._expression, choice("==", "!="), $._expression)),
        prec.left(10, seq($._expression, choice("<", "<=", ">", ">=", "is"), $._expression)),
        prec.left(11, seq($._expression, choice("<<", ">>"), $._expression)),
        prec.left(12, seq($._expression, choice("+", "-"), $._expression)),
        prec.left(13, seq($._expression, choice("*", "/", "%"), $._expression))
      ),

    unary_expression: ($) =>
      prec.right(14, seq(choice("!", "-", "~", "await", "try", "new"), $._expression)),

    postfix_expression: ($) =>
      choice(
        $.call_expression,
        $.member_expression,
        $.index_expression,
        prec.left(15, seq($._expression, "?"))
      ),

    call_expression: ($) =>
      prec.left(
        15,
        seq(
          field("function", $._expression),
          "(",
          optional(commaSep($._expression)),
          ")",
          optional($.block)
        )
      ),

    member_expression: ($) =>
      prec.left(16, seq(field("object", $._expression), choice(".", "::"), field("property", $.identifier))),

    index_expression: ($) =>
      prec.left(16, seq(field("object", $._expression), "[", field("index", $._expression), "]")),

    lambda_expression: ($) =>
      prec.right(
        2,
        seq(
          choice(
            seq("|", optional(commaSep($.identifier)), "|"),
            seq("(", optional(commaSep($.parameter)), ")", "=>")
          ),
          choice($.block, $._expression)
        )
      ),

    struct_literal: ($) =>
      prec.dynamic(
        -1,
        seq(
          field("type", $.identifier),
          "{",
          optional(commaSep(seq($.identifier, ":", $._expression))),
          "}"
        )
      ),

    array_literal: ($) => seq("[", optional(commaSep($._expression)), "]"),

    parenthesized_expression: ($) => seq("(", optional(commaSep($._expression)), ")"),

    _primary_no_struct: ($) =>
      choice(
        $.array_literal,
        $.parenthesized_expression,
        $.fstring,
        $.raw_string,
        $.string,
        $.char_literal,
        $.number,
        $.boolean,
        $.null_literal,
        "self",
        "this",
        "super",
        "Ok",
        "Err",
        "Some",
        "None",
        $.identifier
      ),

    primary_expression: ($) =>
      choice(
        $.struct_literal,
        $.match_statement,
        $._primary_no_struct
      ),

    fstring: ($) =>
      seq(
        'f"',
        repeat(choice("{{", "}}", $.escape_sequence, $.interpolation, /[^"\\{}]+/)),
        '"'
      ),

    interpolation: ($) => seq("{", repeat(choice($.f_escaped_string, /[^}]+/)), "}"),

    f_escaped_string: ($) => seq('\\"', repeat(/[^\\"]+/), '\\"'),

    raw_string: ($) => seq("`", /[^`]*/, "`"),

    string: ($) =>
      seq(
        '"',
        repeat(choice($.escape_sequence, /[^"\\]+/)),
        '"'
      ),

    escape_sequence: ($) => token.immediate(/\\./),

    char_literal: ($) => /'(\\.|[^'\\])'/,

    number: ($) =>
      token(choice(/0x[0-9a-fA-F_]+/, /0b[01_]+/, /0o[0-7_]+/, /[0-9][0-9_]*(\.[0-9_]+)?([eE][+-]?[0-9_]+)?/)),

    boolean: ($) => choice("true", "false"),
    null_literal: ($) => "null",

    identifier: ($) => /[A-Za-z_][A-Za-z0-9_]*/,
  },
});

function commaSep(rule) {
  return seq(rule, repeat(seq(",", rule)), optional(","));
}

function commaSep1(rule) {
  return seq(rule, repeat(seq(",", rule)), optional(","));
}
