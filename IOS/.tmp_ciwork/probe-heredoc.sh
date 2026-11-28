node --version
node --input-type=module - <<'NODE'
console.log('heredoc module ok', process.version);
NODE
echo "exit=$?"
