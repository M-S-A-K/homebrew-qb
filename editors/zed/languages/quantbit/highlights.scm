; QuantBit syntax highlighting queries for Zed / Tree-sitter

(comment) @comment

(attribute) @attribute
(attribute name: (identifier) @attribute)

[
  "fn"
  "let"
  "const"
  "if"
  "else"
  "while"
  "for"
  "in"
  "loop"
  "do"
  "switch"
  "case"
  "default"
  "match"
  "return"
  (break_statement)
  (continue_statement)
  "defer"
  "import"
  "from"
  "as"
  "async"
  "await"
  "comptime"
  "try"
  "link"
  "asm"
  "clog"
  "new"
] @keyword

[
  "struct"
  "class"
  "object"
  "interface"
  "trait"
  "impl"
  "enum"
  "union"
  "extends"
  "implements"
  "pub"
  "priv"
  "mut"
  "secret"
  "is"
] @keyword.type

[
  "int"
  "f64"
  "str"
  "bool"
  "u8"
  "i8"
  "u16"
  "i16"
  "u32"
  "i32"
  "u64"
  "i64"
  "Self"
  "Result"
  "Option"
] @type.builtin

[
  "self"
  "this"
  "super"
] @variable.builtin

[
  (boolean)
  (null_literal)
  "Ok"
  "Err"
  "Some"
  "None"
] @constant.builtin

(number) @number
(string) @string
(raw_string) @string.special
(fstring) @string
(char_literal) @string
(escape_sequence) @string.escape

(interpolation
  "{" @punctuation.special
  "}" @punctuation.special)

(function_declaration
  name: (identifier) @function)

(call_expression
  function: (primary_expression (identifier) @function.call))

(call_expression
  function: (postfix_expression
    (member_expression
      property: (identifier) @function.method)))

(struct_declaration name: (identifier) @type)
(class_declaration name: (identifier) @type)
(interface_declaration name: (identifier) @type)
(trait_declaration name: (identifier) @type)
(enum_declaration name: (identifier) @type)
(union_declaration name: (identifier) @type)
(struct_literal type: (identifier) @type)
(type (identifier) @type)

(parameter name: (identifier) @variable.parameter)
(field_member name: (identifier) @property)
(member_expression property: (identifier) @property)
(const_declaration name: (identifier) @constant)

[
  "|>"
  "||"
  "&&"
  "->"
  "=>"
  "::"
  "=="
  "!="
  "<="
  ">="
  "<<"
  ">>"
  "+="
  "-="
  "*="
  "/="
  "%="
  "&="
  "|="
  "^="
  "<<="
  ">>="
  ".."
  "..="
  "+"
  "-"
  "*"
  "/"
  "%"
  "&"
  "|"
  "^"
  "~"
  "!"
  "="
  "<"
  ">"
  "?"
] @operator

["(" ")" "[" "]" "{" "}"] @punctuation.bracket
["," ":" ";" "."] @punctuation.delimiter
