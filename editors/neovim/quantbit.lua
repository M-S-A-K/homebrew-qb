-- QuantBit (.qb) Universal Neovim Integration (LSP v2.0.0 + Native DAP Debugger + Run/Format)
-- Usage in init.lua:
--   dofile("/path/to/editors/neovim/quantbit.lua").setup({ qbq_path = "qbq" })

local M = {}

vim.filetype.add({
  extension = { qb = "quantbit" },
})

function M.setup(opts)
  opts = opts or {}
  local qbq_path = opts.qbq_path or "qbq"
  local dap_script = opts.dap_script or (debug.getinfo(1, "S").source:sub(2):match("(.*/)") .. "../vscode-quantbit/qb-dap.js")
  local group = vim.api.nvim_create_augroup("QuantBitIDE", { clear = true })

  -- Optional nvim-dap integration (if user has mfussenegger/nvim-dap installed)
  local ok_dap, dap = pcall(require, "dap")
  if ok_dap then
    dap.adapters.quantbit = {
      type = "executable",
      command = "node",
      args = { dap_script },
    }
    dap.configurations.quantbit = {
      {
        type = "quantbit",
        request = "launch",
        name = "Debug QuantBit File",
        program = "${file}",
        qbqPath = qbq_path,
        stopOnEntry = false,
      },
    }
  end

  vim.api.nvim_create_autocmd("FileType", {
    group = group,
    pattern = "quantbit",
    callback = function(args)
      local fname = vim.api.nvim_buf_get_name(args.buf)
      local root_dir = vim.fs.root(args.buf, { "qb.json", ".git" })
      if not root_dir and fname ~= "" then root_dir = vim.fs.dirname(fname) end

      vim.bo[args.buf].commentstring = "# %s"
      vim.bo[args.buf].shiftwidth = 4
      vim.bo[args.buf].tabstop = 4
      vim.bo[args.buf].expandtab = true

      vim.lsp.start({
        name = "qbq-lsp",
        cmd = { qbq_path, "lsp" },
        root_dir = root_dir,
      })

      vim.api.nvim_buf_create_user_command(args.buf, "QuantBitFormat", function()
        vim.lsp.buf.format({ async = false })
      end, { desc = "Format current QuantBit file via qbq lsp" })

      vim.api.nvim_buf_create_user_command(args.buf, "QuantBitRun", function()
        vim.cmd("write")
        local f = vim.fn.shellescape(vim.api.nvim_buf_get_name(args.buf))
        vim.cmd("split | terminal " .. vim.fn.shellescape(qbq_path) .. " run " .. f)
      end, { desc = "Run current QuantBit file" })

      vim.api.nvim_buf_create_user_command(args.buf, "QuantBitDebug", function()
        if ok_dap then dap.continue() else vim.notify("Install nvim-dap for interactive debugging", vim.log.levels.WARN) end
      end, { desc = "Debug current QuantBit file via QuantBit Native DAP" })
    end,
  })
end

return M
