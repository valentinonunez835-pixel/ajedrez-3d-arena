(() => {
  "use strict";

  const ROWS = 9;
  const COLS = 8;
  const FILES = "ABCDEFGH";
  const NAMES = { p: "Peón", r: "Torre", n: "Caballo", b: "Alfil", q: "Dama", k: "Rey", cb: "Alfil Coronado", qr: "Dama-Rey" };
  const VALUES = { p: 10, n: 30, b: 32, r: 50, cb: 70, q: 90, qr: 110, k: 9000 };
  const GLYPHS = {
    w: { p: "♙", r: "♖", n: "♘", b: "♗", q: "♕", k: "♔", cb: "♗♔", qr: "♕♔" },
    b: { p: "♟", r: "♜", n: "♞", b: "♝", q: "♛", k: "♚", cb: "♝♚", qr: "♛♚" }
  };
  const $ = (id) => document.getElementById(id);
  const config = window.ARENA_CONFIG || {};
  const backendReady = Boolean(config.supabaseUrl && config.supabaseAnonKey && window.supabase);
  const db = backendReady ? window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey) : null;

  let user = null;
  let guest = false;
  let signUpMode = true;
  let state;
  let turn = "w";
  let selected = null;
  let moves = [];
  let mode = "ai";
  let difficulty = 2;
  let gameOver = false;
  let onlineGame = null;
  let onlineChannel = null;
  let onlineColor = "w";
  let lastMove = null;
  let searchToken = 0;

  const inBounds = (r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS;
  const royal = (piece) => piece && ["k", "cb", "qr"].includes(piece.type);
  const makePiece = (type, color) => ({ type, color, hasCaptured: false, disguise: null });

  function initialState() {
    const board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
    for (let c = 0; c < COLS; c++) {
      board[0][c] = makePiece(back[c], "b");
      board[1][c] = makePiece("p", "b");
      board[8][c] = makePiece(back[c], "w");
      board[7][c] = makePiece("p", "w");
    }
    board[2][3] = makePiece("cb", "b");
    board[2][4] = makePiece("qr", "b");
    board[6][3] = makePiece("cb", "w");
    board[6][4] = makePiece("qr", "w");
    return board;
  }

  function copyBoard(board) {
    return board.map((row) => row.map((piece) => piece ? { ...piece } : null));
  }

  function addSliding(board, r, c, color, dirs, result) {
    for (const [dr, dc] of dirs) {
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc)) {
        const target = board[nr][nc];
        if (target) {
          if (target.color !== color) result.push({ r: nr, c: nc });
          break;
        }
        result.push({ r: nr, c: nc });
        nr += dr;
        nc += dc;
      }
    }
  }

  function addSteps(board, r, c, color, offsets, result) {
    for (const [dr, dc] of offsets) {
      const nr = r + dr, nc = c + dc;
      if (inBounds(nr, nc) && (!board[nr][nc] || board[nr][nc].color !== color)) result.push({ r: nr, c: nc });
    }
  }

  function pseudoMoves(board, r, c, attackOnly = false) {
    const piece = board[r]?.[c];
    if (!piece) return [];
    const color = piece.color;
    const type = piece.disguise || piece.type;
    const ortho = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const all = [...ortho, ...diag];
    const result = [];
    const canSlide = (dirs) => addSliding(board, r, c, color, dirs, result);

    if (type === "p") {
      const dir = color === "w" ? -1 : 1;
      if (!attackOnly && inBounds(r + dir, c) && !board[r + dir][c]) {
        result.push({ r: r + dir, c });
        const start = color === "w" ? 7 : 1;
        if (r === start && !board[r + 2 * dir][c]) result.push({ r: r + 2 * dir, c });
      }
      for (const dc of [-1, 1]) {
        const nr = r + dir, nc = c + dc;
        if (inBounds(nr, nc) && (attackOnly || (board[nr][nc] && board[nr][nc].color !== color))) result.push({ r: nr, c: nc });
      }
    } else if (type === "r") canSlide(ortho);
    else if (type === "b") canSlide(diag);
    else if (type === "q") canSlide(all);
    else if (type === "n") addSteps(board, r, c, color, [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]], result);
    else if (type === "k") addSteps(board, r, c, color, all, result);
    else if (type === "cb") {
      canSlide(diag);
      addSteps(board, r, c, color, all, result);
    } else if (type === "qr") {
      canSlide(all);
      addSteps(board, r, c, color, all, result);
    }
    return result;
  }

  function isInCheck(board, color) {
    let kings = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (board[r][c]?.color === color && royal(board[r][c])) kings.push({ r, c });
    }
    if (!kings.length) return true;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const piece = board[r][c];
      if (piece && piece.color !== color && pseudoMoves(board, r, c, true).some((m) => kings.some((k) => k.r === m.r && k.c === m.c))) return true;
    }
    return false;
  }

  function applyMove(board, from, to) {
    const next = copyBoard(board);
    const piece = next[from.r][from.c];
    const captured = next[to.r][to.c];
    piece.hasCaptured ||= Boolean(captured);
    piece.disguise = null;
    next[to.r][to.c] = piece;
    next[from.r][from.c] = null;
    if (piece.type === "p" && (to.r === 0 || to.r === ROWS - 1)) piece.type = "q";
    return { board: next, captured };
  }

  function legalMoves(board, r, c) {
    const piece = board[r]?.[c];
    if (!piece) return [];
    return pseudoMoves(board, r, c).filter((to) => {
      if (royal(board[to.r][to.c])) return false;
      const trial = applyMove(board, { r, c }, to).board;
      return !isInCheck(trial, piece.color);
    });
  }

  function allLegal(board, color) {
    const result = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (board[r][c]?.color === color) {
        for (const to of legalMoves(board, r, c)) result.push({ from: { r, c }, to });
      }
    }
    return result;
  }

  function isMyTurn() {
    return mode !== "online" || turn === onlineColor;
  }

  function coord(pos) {
    return `${FILES[pos.c]}${ROWS - pos.r}`;
  }

  function renderBoard() {
    const boardEl = $("chessboard");
    boardEl.replaceChildren();
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const square = document.createElement("button");
      square.type = "button";
      square.className = `square ${(r + c) % 2 ? "dark" : "light"}`;
      square.setAttribute("role", "gridcell");
      square.setAttribute("aria-label", `${coord({ r, c })}${state[r][c] ? ` ${NAMES[state[r][c].type]}` : ""}`);
      if (selected?.r === r && selected?.c === c) square.classList.add("selected");
      if (lastMove && ((lastMove.from.r === r && lastMove.from.c === c) || (lastMove.to.r === r && lastMove.to.c === c))) square.classList.add("last-move");
      const targetMove = moves.find((move) => move.r === r && move.c === c);
      if (targetMove) square.classList.add(state[r][c] ? "capture" : "valid");
      const piece = state[r][c];
      if (piece) {
        const span = document.createElement("span");
        span.className = `piece ${piece.color === "w" ? "white" : "black"} ${["cb", "qr"].includes(piece.type) ? "special" : ""}`;
        const shownType = piece.disguise || piece.type;
        span.textContent = GLYPHS[piece.color][piece.type] || GLYPHS[piece.color][shownType] || "●";
        if (piece.disguise) span.textContent = GLYPHS[piece.color][piece.disguise];
        square.append(span);
      }
      square.addEventListener("click", () => onSquareClick(r, c));
      boardEl.append(square);
    }
    const isCheck = isInCheck(state, turn);
    $("game-status").textContent = gameOver ? "Partida terminada" : isCheck ? `${turn === "w" ? "Blancas" : "Negras"} en jaque` : `Turno: ${turn === "w" ? "Blancas" : "Negras"}`;
    $("game-title").textContent = isMyTurn() ? "Tu turno" : "Turno del rival";
  }

  function setMessage(id, text, error = false) {
    const node = $(id);
    node.textContent = text;
    node.classList.toggle("error", error);
  }

  function showScreen(name) {
    $("auth-screen").classList.toggle("hidden", name !== "auth");
    $("lobby-screen").classList.toggle("hidden", name !== "lobby");
    $("game-screen").classList.toggle("hidden", name !== "game");
    $("account-bar").classList.toggle("hidden", !user);
    $("user-label").textContent = user?.email || "";
  }

  function resetGame() {
    state = initialState();
    turn = "w";
    selected = null;
    moves = [];
    gameOver = false;
    lastMove = null;
    onlineGame = null;
    mode = "ai";
    onlineColor = "w";
    $("camouflage-panel").classList.add("hidden");
    $("piece-info").textContent = "Selecciona una pieza para ver sus habilidades.";
  }

  async function beginAiGame(selectedDifficulty = Number($("difficulty").value)) {
    searchToken++;
    mode = "ai";
    difficulty = selectedDifficulty;
    resetGame();
    mode = "ai";
    difficulty = selectedDifficulty;
    $("game-mode-label").textContent = guest ? "PRÁCTICA LOCAL" : "CONTRA IA";
    $("back-button").textContent = "← Salir";
    showScreen("game");
    renderBoard();
  }

  function closeOnlineChannel() {
    if (onlineChannel && db) db.removeChannel(onlineChannel);
    onlineChannel = null;
  }

  async function beginOnlineGame(game, color) {
    searchToken++;
    closeOnlineChannel();
    resetGame();
    mode = "online";
    onlineGame = game;
    onlineColor = color;
    state = Array.isArray(game.state) && game.state.length === ROWS && game.state.every((row) => Array.isArray(row) && row.length === COLS)
      ? game.state
      : initialState();
    turn = game.turn || "w";
    $("game-mode-label").textContent = "MULTIJUGADOR";
    showScreen("game");
    renderBoard();
    onlineChannel = db.channel(`arena-game-${game.id}`);
    onlineChannel.on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "arena_games", filter: `id=eq.${game.id}`
    }, (payload) => {
      const updated = payload.new;
      if (!updated || updated.status !== "playing") return;
      state = updated.state;
      turn = updated.turn;
      gameOver = Boolean(updated.winner);
      if (gameOver) setMessage("lobby-message", updated.winner === user.id ? "¡Ganaste la partida!" : "La partida terminó.");
      renderBoard();
    }).subscribe();
  }

  async function readGame(id) {
    const { data, error } = await db.from("arena_games").select("*").eq("id", id).single();
    if (error) throw error;
    return data;
  }

  async function findOnlineGame() {
    setMessage("lobby-message", "Buscando rival conectado… Si no aparece nadie en 20 segundos, empezará una partida contra la IA.");
    $("start-button").disabled = true;
    const { data, error } = await db.rpc("matchmake_arena");
    if (error) {
      $("start-button").disabled = false;
      setMessage("lobby-message", `No se pudo buscar partida: ${error.message}`, true);
      return;
    }
    const match = Array.isArray(data) ? data[0] : data;
    if (!match?.game_id || !match?.color) {
      $("start-button").disabled = false;
      setMessage("lobby-message", "El servidor no devolvió una partida válida.", true);
      return;
    }
    const startedAt = Date.now();
    const matchId = match.game_id;
    const timeout = 20000;
    const poll = async () => {
      try {
        const game = await readGame(matchId);
        if (game.status === "playing") {
          $("start-button").disabled = false;
          setMessage("lobby-message", "");
          await beginOnlineGame(game, match.color);
          return;
        }
        if (Date.now() - startedAt >= timeout) {
          await db.rpc("cancel_waiting_arena", { waiting_game_id: matchId });
          $("start-button").disabled = false;
          setMessage("lobby-message", "No encontramos rival. Empieza una partida contra la IA.");
          await beginAiGame(Number($("difficulty").value));
          return;
        }
        window.setTimeout(poll, 1200);
      } catch (err) {
        $("start-button").disabled = false;
        setMessage("lobby-message", `No se pudo conectar con la partida: ${err.message}`, true);
      }
    };
    await poll();
  }

  function finishIfGameOver() {
    const enemy = turn;
    const royals = [];
    for (const row of state) for (const piece of row) if (piece && piece.color === enemy && royal(piece)) royals.push(piece);
    if (!royals.length) {
      gameOver = true;
      $("game-status").textContent = "¡Victoria!";
      $("game-title").textContent = "¡Ganaste!";
      return true;
    }
    if (!allLegal(state, enemy).length) {
      gameOver = true;
      const winner = enemy === "w" ? "Negras" : "Blancas";
      $("game-status").textContent = isInCheck(state, enemy) ? "Jaque mate" : "Sin movimientos";
      $("game-title").textContent = `Ganan ${winner}`;
      return true;
    }
    return false;
  }

  async function persistOnlineMove(winner = null) {
    const patch = { state, turn, winner, status: winner ? "finished" : "playing" };
    const { error } = await db.from("arena_games").update(patch).eq("id", onlineGame.id);
    if (error) setMessage("piece-info", `No se pudo sincronizar el movimiento: ${error.message}`, true);
  }

  async function onSquareClick(r, c) {
    if (gameOver || !isMyTurn()) return;
    const piece = state[r][c];
    if (!selected) {
      if (!piece || piece.color !== turn) return;
      selected = { r, c };
      moves = legalMoves(state, r, c);
      $("piece-info").textContent = `${NAMES[piece.type]}${piece.disguise ? ` (camuflaje: ${NAMES[piece.disguise]})` : ""}${piece.hasCaptured ? " · Camuflaje desbloqueado" : ""}.`;
      $("camouflage-panel").classList.toggle("hidden", !piece.hasCaptured);
      $("camouflage").value = piece.disguise || "";
      renderBoard();
      return;
    }
    if (selected.r === r && selected.c === c) {
      selected = null;
      moves = [];
      $("camouflage-panel").classList.add("hidden");
      renderBoard();
      return;
    }
    if (piece?.color === turn) {
      selected = { r, c };
      moves = legalMoves(state, r, c);
      $("piece-info").textContent = `${NAMES[piece.type]}${piece.hasCaptured ? " · Camuflaje desbloqueado" : ""}.`;
      $("camouflage-panel").classList.toggle("hidden", !piece.hasCaptured);
      $("camouflage").value = piece.disguise || "";
      renderBoard();
      return;
    }
    if (!moves.some((move) => move.r === r && move.c === c)) return;
    const from = selected;
    const outcome = applyMove(state, from, { r, c });
    state = outcome.board;
    lastMove = { from, to: { r, c } };
    selected = null;
    moves = [];
    turn = turn === "w" ? "b" : "w";
    $("camouflage-panel").classList.add("hidden");
    const finished = finishIfGameOver();
    renderBoard();
    if (mode === "online") await persistOnlineMove(finished ? user.id : null);
    if (finished || mode !== "ai") return;
    window.setTimeout(playAiMove, 400);
  }

  function scoreBoard(board, color) {
    let total = 0;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const piece = board[r][c];
      if (!piece) continue;
      const value = VALUES[piece.type] || 0;
      const center = 4 - Math.abs(3.5 - c) + 4 - Math.abs(4 - r);
      total += (piece.color === color ? 1 : -1) * (value + center * 0.6);
    }
    if (isInCheck(board, color)) total -= 120;
    if (isInCheck(board, color === "w" ? "b" : "w")) total += 120;
    return total;
  }

  function chooseAiMove() {
    const candidates = allLegal(state, "b");
    if (!candidates.length) return null;
    const rated = candidates.map((move) => {
      const applied = applyMove(state, move.from, move.to);
      let value = scoreBoard(applied.board, "b");
      if (applied.captured) value += VALUES[applied.captured.type] * 0.8;
      return { move, value: value + Math.random() * (difficulty === 1 ? 45 : 8) };
    });
    rated.sort((a, b) => b.value - a.value);
    if (difficulty === 1) return rated[Math.floor(Math.random() * Math.min(6, rated.length))].move;
    if (difficulty >= 3) {
      for (const candidate of rated.slice(0, 8)) {
        const afterAi = applyMove(state, candidate.move.from, candidate.move.to).board;
        const replies = allLegal(afterAi, "w");
        if (!replies.length) continue;
        const bestReply = Math.max(...replies.map((reply) => {
          const afterReply = applyMove(afterAi, reply.from, reply.to);
          return scoreBoard(afterReply.board, "b") + (afterReply.captured ? VALUES[afterReply.captured.type] * 0.8 : 0);
        }));
        candidate.value = candidate.value * 1.2 - bestReply * 0.7;
      }
      rated.sort((a, b) => b.value - a.value);
    }
    return rated[0].move;
  }

  function playAiMove() {
    if (mode !== "ai" || gameOver || turn !== "b") return;
    const choice = chooseAiMove();
    if (!choice) {
      gameOver = true;
      $("game-status").textContent = isInCheck(state, "b") ? "Jaque mate" : "Sin movimientos";
      $("game-title").textContent = "¡Ganaste!";
      return;
    }
    state = applyMove(state, choice.from, choice.to).board;
    lastMove = { from: choice.from, to: choice.to };
    turn = "w";
    const finished = finishIfGameOver();
    renderBoard();
    if (!finished) $("game-status").textContent = isInCheck(state, "w") ? "¡Estás en jaque!" : "Tu turno";
  }

  function setAuthMode(signup) {
    signUpMode = signup;
    $("auth-title").textContent = signup ? "Crea tu cuenta" : "Inicia sesión";
    $("auth-subtitle").textContent = signup ? "Regístrate o entra para jugar online." : "Vuelve a la arena y juega online.";
    $("auth-submit").textContent = signup ? "Crear cuenta" : "Entrar";
    $("auth-toggle").textContent = signup ? "¿Ya tienes cuenta? Inicia sesión" : "¿No tienes cuenta? Regístrate";
    $("password").autocomplete = signup ? "new-password" : "current-password";
    setMessage("auth-message", "");
  }

  async function handleAuth(event) {
    event.preventDefault();
    if (!backendReady) {
      setMessage("auth-message", "Configura Supabase para activar el acceso con cuenta.", true);
      return;
    }
    const email = $("email").value.trim();
    const password = $("password").value;
    $("auth-submit").disabled = true;
    try {
      const result = signUpMode
        ? await db.auth.signUp({ email, password })
        : await db.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (result.data.session) {
        user = result.data.user;
        showScreen("lobby");
      } else {
        setAuthMode(false);
        setMessage("auth-message", "Cuenta creada. Revisa tu correo para confirmar el registro y luego inicia sesión.");
      }
    } catch (error) {
      setMessage("auth-message", error.message || "No se pudo completar el acceso.", true);
    } finally {
      $("auth-submit").disabled = false;
    }
  }

  async function signOut() {
    if (db && user && !guest) await db.auth.signOut();
    user = null;
    guest = false;
    closeOnlineChannel();
    showScreen("auth");
    setAuthMode(true);
  }

  function selectMode(next) {
    mode = next;
    $("mode-ai").classList.toggle("active", next === "ai");
    $("mode-online").classList.toggle("active", next === "online");
    $("difficulty-wrap").classList.toggle("hidden", next !== "ai");
    $("mode-title").textContent = next === "ai" ? "Reta a la IA" : "Busca un rival";
    $("mode-description").textContent = next === "ai" ? "Escoge el nivel y empieza una partida en el tablero custom." : "Buscaremos a otra persona conectada. Si no aparece nadie, podrás jugar contra la IA.";
    $("start-button").textContent = next === "ai" ? "Empezar partida" : "Buscar rival";
    setMessage("lobby-message", "");
  }

  $("auth-form").addEventListener("submit", handleAuth);
  $("auth-toggle").addEventListener("click", () => setAuthMode(!signUpMode));
  $("practice-button").addEventListener("click", () => {
    guest = true;
    user = null;
    $("account-bar").classList.add("hidden");
    showScreen("lobby");
    selectMode("ai");
  });
  $("sign-out").addEventListener("click", signOut);
  $("mode-ai").addEventListener("click", () => selectMode("ai"));
  $("mode-online").addEventListener("click", () => selectMode("online"));
  $("start-button").addEventListener("click", () => {
    if (mode === "online" && db && user) findOnlineGame();
    else if (mode === "online") setMessage("lobby-message", "El multijugador requiere una cuenta y la configuración de Supabase.", true);
    else beginAiGame(Number($("difficulty").value));
  });
  $("back-button").addEventListener("click", () => {
    searchToken++;
    closeOnlineChannel();
    showScreen(user ? "lobby" : "auth");
  });
  $("apply-camouflage").addEventListener("click", () => {
    if (!selected) return;
    const piece = state[selected.r][selected.c];
    if (!piece?.hasCaptured) return;
    piece.disguise = $("camouflage").value || null;
    selected = null;
    moves = [];
    $("camouflage-panel").classList.add("hidden");
    $("piece-info").textContent = "Camuflaje aplicado. Selecciona otra pieza para continuar.";
    renderBoard();
    if (mode === "online") persistOnlineMove();
  });

  $("setup-notice").classList.toggle("hidden", backendReady);
  $("practice-button").classList.toggle("hidden", false);
  if (!backendReady) $("auth-submit").disabled = true;

  if (db) {
    db.auth.getSession().then(({ data }) => {
      if (data.session) {
        user = data.session.user;
        showScreen("lobby");
      }
    }).catch((error) => setMessage("auth-message", error.message, true));
    db.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        user = session.user;
        showScreen("lobby");
      } else if (user) {
        user = null;
        showScreen("auth");
      }
    });
  }
})();