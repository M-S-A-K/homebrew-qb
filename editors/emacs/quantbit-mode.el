;;; quantbit-mode.el --- QuantBit (.qb) Major Mode + Eglot LSP + Run/Format -*- lexical-binding: t; -*-

(defgroup quantbit nil "QuantBit language support." :group 'languages)
(defcustom quantbit-qbq-executable "qbq" "Path to qbq binary." :type 'string :group 'quantbit)

(defvar quantbit-font-lock-keywords
  `(("#.*$" . font-lock-comment-face)
    ("@[A-Za-z_][A-Za-z0-9_]*" . font-lock-preprocessor-face)
    (,(regexp-opt '("fn" "let" "const" "if" "else" "while" "for" "in" "loop" "match" "switch" "case" "default" "return" "break" "continue" "defer" "import" "as" "async" "await" "try" "clog" "panic" "assert") 'words) . font-lock-keyword-face)
    (,(regexp-opt '("struct" "class" "enum" "trait" "impl" "pub" "priv" "int" "f64" "str" "bool" "u8" "i8" "u16" "i16" "u32" "i32" "u64" "i64" "Result" "Option") 'words) . font-lock-type-face)
    (,(regexp-opt '("true" "false" "Ok" "Err" "Some" "None" "null") 'words) . font-lock-constant-face)))

(defun quantbit-run-file ()
  "Run the current QuantBit file via qbq run."
  (interactive)
  (save-buffer)
  (compile (format "%s run %s" (shell-quote-argument quantbit-qbq-executable) (shell-quote-argument (buffer-file-name)))))

(defun quantbit-format-buffer ()
  "Format the current QuantBit file via qbq fmt."
  (interactive)
  (save-buffer)
  (call-process quantbit-qbq-executable nil nil nil "fmt" "-w" (buffer-file-name))
  (revert-buffer t t t))

;;;###autoload
(define-derived-mode quantbit-mode prog-mode "QuantBit"
  "Major mode for editing QuantBit (.qb) source files."
  (setq-local font-lock-defaults '(quantbit-font-lock-keywords))
  (setq-local comment-start "# ")
  (setq-local tab-width 4)
  (setq-local indent-tabs-mode nil))

;;;###autoload
(add-to-list 'auto-mode-alist '("\\.qb\\'" . quantbit-mode))

(with-eval-after-load 'eglot
  (add-to-list 'eglot-server-programs `(quantbit-mode . (,quantbit-qbq-executable "lsp"))))

(provide 'quantbit-mode)
;;; quantbit-mode.el ends here
