// server.js
const express = require("express");
const bodyParser = require("body-parser");
const bcrypt = require("bcrypt");
const { v4: uuidv4 } = require("uuid");
const fs = require("fs");
const path = require("path");
const http = require("http");
const WebSocket = require("ws");
const cors = require("cors");
// Importa as funções utilitárias
const {
  getInitialDeck,
  generateInitialCollection,
  CARD_CATALOG, // Deve ser o array de cartas base
} = require("./utils/cardUtils.js");

const { determineAiActions, calculateReward } = require("./utils/aiLogic"); // Implementação da lógica da IA

const app = express();
const PORT = 3000;

const USER_DATA_FILE = path.join(__dirname, "./data/users.json");

// Middleware
app.use(cors());
app.use(bodyParser.json());

// ==========================================================
// FUNÇÕES DE UTILIDADE (loadUsers, saveUsers)
// ==========================================================

/**
 * Carrega todos os usuários do arquivo JSON.
 */
function loadUsers() {
  try {
    console.log("DEBUG: Tentando carregar arquivo...");
    if (!fs.existsSync(USER_DATA_FILE)) {
      console.log("DEBUG: Arquivo não existe. Retornando vazio.");
      return {};
    }
    const data = fs.readFileSync(USER_DATA_FILE, "utf8");
    console.log("DEBUG: Arquivo carregado.");
    return data ? JSON.parse(data) : {};
  } catch (error) {
    console.error("ERRO GRAVE AO CARREGAR ARQUIVO:", error.message);
    return {};
  }
}

/**
 * Salva o objeto de usuários no arquivo JSON.
 */
function saveUsers(users) {
  fs.writeFileSync(USER_DATA_FILE, JSON.stringify(users, null, 2), "utf8");
}

// ==========================================================
// ROTAS HTTP (REGISTRO E LOGIN)
// ==========================================================

app.post("/auth/register", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res
      .status(400)
      .json({ message: "Nome de usuário e senha são obrigatórios." });
  }

  const users = loadUsers();

  // Verifica se o nome de usuário já existe
  const userExists = Object.values(users).some(
    (user) => user.username === username
  );
  if (userExists) {
    return res.status(409).json({ message: "Nome de usuário já está em uso." });
  }

  console.log(`Recebido: ${username}. Pulando bcrypt.`);

  try {
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const initialDeckIds = getInitialDeck();
    const initialCollection = generateInitialCollection(initialDeckIds);

    const userId = uuidv4();
    const newUser = {
      userId,
      username,
      passwordHash,
      pontosVida: 8000,
      estrelasPrata: 0,
      estrelasOuro: 0,
      colecao: initialCollection,
      deckAtual: initialDeckIds,
    };

    console.log(`Usuário ${username} criado com sucesso!`);

    users[userId] = newUser;
    saveUsers(users);

    res.status(201).json({
      message: "Usuário registrado com sucesso! Você recebeu seu deck inicial.",
      user: {
        userId,
        username,
        deckSize: newUser.deckAtual.length,
      },
    });
  } catch (error) {
    console.error("Erro no registro:", error);
    res.status(500).json({ message: "Erro interno no servidor." });
  }
});

app.post("/auth/login", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res
      .status(400)
      .json({ message: "Nome de usuário e senha são obrigatórios." });
  }

  const users = loadUsers();

  const user = Object.values(users).find((u) => u.username === username);

  if (!user) {
    return res
      .status(401)
      .json({ message: "Nome de usuário ou senha incorretos." });
  }

  try {
    const isMatch = await bcrypt.compare(password, user.passwordHash);

    if (isMatch) {
      res.status(200).json({
        message: "Login realizado com sucesso!",
        user: {
          userId: user.userId,
          username: user.username,
          estrelasPrata: user.estrelasPrata,
          estrelasOuro: user.estrelasOuro,
        },
      });
    } else {
      res.status(401).json({ message: "Nome de usuário ou senha incorretos." });
    }
  } catch (error) {
    console.error("Erro no login:", error);
    res.status(500).json({ message: "Erro interno no servidor." });
  }
});

// ==========================================================
// CRIAÇÃO DO SERVIDOR HTTP E WEBSOCKET
// ==========================================================

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Mapeamento para gerenciar as partidas em andamento
const activeGames = {}; // { [gameId]: { playerWs: ws, gameState: {...} } }

// Lógica de conexão do WebSocket
wss.on("connection", (ws) => {
  console.log("Cliente WebSocket conectado.");

  ws.isAlive = true;

  ws.on("message", (message) => {
    try {
      const data = JSON.parse(message);
      console.log(
        `Mensagem recebida de ${ws.userId || "Desconhecido"}:`,
        data.type
      );

      switch (data.type) {
        case "AUTH_CONNECT":
          ws.userId = data.userId;
          console.log(`Usuário ${data.userId} autenticado via WS.`);
          ws.send(
            JSON.stringify({
              type: "STATUS",
              message: "Conexão WS autenticada.",
            })
          );
          break;

        case "START_AI_GAME":
          handleStartAiGame(ws, data);
          break;

        case "GAME_ACTION":
          handleGameAction(ws, data);
          break;

        default:
          ws.send(
            JSON.stringify({
              type: "ERROR",
              message: "Tipo de mensagem desconhecido.",
            })
          );
      }
    } catch (e) {
      console.error("Erro ao analisar mensagem WS:", e.message);
      ws.send(
        JSON.stringify({
          type: "ERROR",
          message: "Formato de mensagem inválido (JSON esperado).",
        })
      );
    }
  });

  ws.on("close", () => {
    console.log(
      `Cliente WebSocket desconectado. (UserId: ${ws.userId || "N/A"})`
    );
    // Lógica de limpeza de partida
    if (ws.gameId && activeGames[ws.gameId]) {
      delete activeGames[ws.gameId];
      console.log(`Partida ${ws.gameId} encerrada devido à desconexão.`);
    }
  });
});

// ==========================================================
// FUNÇÕES DE LÓGICA DO JOGO (WebSockets Handlers)
// ==========================================================

/**
 * Inicializa e armazena o estado de uma nova partida contra a IA.
 */
function handleStartAiGame(ws, data) {
  if (!ws.userId) {
    ws.send(
      JSON.stringify({
        type: "ERROR",
        message: "É necessário fazer login para iniciar um jogo.",
      })
    );
    return;
  }

  const users = loadUsers();
  const user = users[ws.userId];
  const aiLevel = data.aiLevel || "FACIL"; // Default para FACIL

  if (!user || user.deckAtual.length !== 20) {
    return ws.send(
      JSON.stringify({
        type: "ERROR",
        message: "Usuário não encontrado ou deck inválido.",
      })
    );
  }

  const gameId = uuidv4();

  try {
    // Modificação: initializeGame agora define o primeiro jogador e turnCount
    const newGame = initializeGame(user, aiLevel, gameId); 
    activeGames[gameId] = {
      gameId,
      playerWs: ws,
      gameState: newGame,
    };
    ws.gameId = gameId;

    ws.send(
      JSON.stringify({
        type: "GAME_START",
        gameId: gameId,
        aiLevel: aiLevel,
        initialState: getPublicState(newGame),
      })
    );
  } catch (e) {
    console.error("Erro ao inicializar o jogo:", e.message);
    ws.send(
      JSON.stringify({ type: "ERROR", message: "Erro ao iniciar a partida." })
    );
  }
}

/**
 * Lógica para processar as ações do jogador durante o jogo.
 */
function handleGameAction(ws, data) {
  if (!ws.gameId || !activeGames[ws.gameId]) {
    return ws.send(
      JSON.stringify({ type: "ERROR", message: "Partida não encontrada." })
    );
  }

  const gameSession = activeGames[ws.gameId];
  let state = gameSession.gameState;
  const isPlayerTurn = state.currentPlayerId === ws.userId;
  const actionType = data.actionType;

  if (!isPlayerTurn) {
    return ws.send(
      JSON.stringify({ type: "ERROR", message: "Não é o seu turno." })
    );
  }

  // --- 1. AÇÃO DO JOGADOR ---
  if (actionType !== "END_TURN") {
    // processPlayerAction retorna um objeto { success: boolean, message?: string }
    const result = processPlayerAction(state, ws.userId, data);
    if (!result.success) {
      return ws.send(
        JSON.stringify({
          type: "ERROR",
          message: result.message || "Ação inválida ou fora de fase.",
        })
      );
    }
    // Se foi um ataque ou dano, verifica vitória
    const winner = checkWinCondition(state);
    if (winner) {
      return endGame(gameSession, winner);
    }
  }

  // --- 2. FIM DO TURNO ---
  if (actionType === "END_TURN") {
    // ⭐️ MUDANÇA 3A: Incrementa o contador de turno ao final do ciclo (player)
    state.turnCount += 1;
    
    state.currentPlayerId = "AI";
    state.phase = "DRAW";

    // Atualiza o estado do jogador antes da IA jogar
    ws.send(
      JSON.stringify({ type: "GAME_UPDATE", state: getPublicState(state) })
    );

    // Inicia o turno da IA após um pequeno delay para UX
    setTimeout(() => executeAiTurn(gameSession), 1000);
    return;
  }

  // Se a ação não terminou o turno, apenas atualiza o estado
  ws.send(
    JSON.stringify({ type: "GAME_UPDATE", state: getPublicState(state) })
  );
}

/**
 * Executa todas as ações do turno da IA
 */
function executeAiTurn(gameSession) {
  let state = gameSession.gameState;
  const ws = gameSession.playerWs;

  // 1. Fase de Compra da IA
  if (state.opponent.deck.length > 0) {
    const drawnCard = state.opponent.deck.shift();
    state.opponent.mao.push(drawnCard);
    ws.send(
      JSON.stringify({
        type: "AI_ACTION",
        action: "DRAW_CARD",
        cardCount: state.opponent.deck.length,
      })
    );
  }

  // 2. A IA determina e executa suas ações
  const aiActions = determineAiActions(state);
  processAiActions(state, aiActions);

  // 3. Verifica a vitória após as ações da IA
  const winner = checkWinCondition(state);
  if (winner) {
    return endGame(gameSession, winner);
  }

  // 4. Termina o turno e passa para o jogador
  state.currentPlayerId = state.player.userId;
  state.phase = "DRAW"; // Começa o próximo turno com a fase de Compra do jogador

// NOVO: Resetar o estado de ataque dos monstros do jogador E da IA (próximo turno)
  state.player.campoMonstro.forEach(m => {
    m.hasAttacked = false;
  });
  state.opponent.campoMonstro.forEach(m => {
    m.hasAttacked = false;
  });


  ws.send(
    JSON.stringify({
      type: "GAME_UPDATE",
      message: "Turno da IA concluído. Sua vez de comprar!",
      state: getPublicState(state),
    })
  );
}

/**
 * Aplica a ação do jogador ao estado do jogo.
 * Retorna um objeto { success: boolean, message?: string }.
 */
function processPlayerAction(state, userId, data) {
  const player = state.player;
  const opponent = state.opponent; 

  if (data.actionType === "PLAY_MONSTER") {
    // ... (Ação de jogar monstro)
    const cardIndex = player.mao.findIndex((c) => c.instanceId === data.cardId);
    const card = player.mao[cardIndex];

    if (
      cardIndex !== -1 &&
      card.tipo === "Monstro" &&
      player.campoMonstro.length < 5
    ) {
      const monster = player.mao.splice(cardIndex, 1)[0];
      monster.position = data.position; // ATK ou DEF
      monster.hasAttacked = false;
      player.campoMonstro.push(monster);
      return { success: true };
    }
    return { success: false, message: "Não foi possível jogar a carta." };
  }

  // Lógica para Draw Card
  if (data.actionType === "DRAW_CARD" && state.phase === "DRAW") {
    if (player.deck.length > 0) {
      const drawnCard = player.deck.shift();
      player.mao.push(drawnCard);
      state.phase = "MAIN_1"; // Avança a fase
      return { success: true };
    }
    return { success: false, message: "Seu deck está vazio." };
  }

  // ===============================================
  // ⭐️ MUDANÇA 2: LÓGICA DE ATAQUE COM RESTRIÇÃO DE PRIMEIRO TURNO
  // ===============================================
  if (data.actionType === "ATTACK") {
    // Verifica a restrição do primeiro turno (se o jogador for o primeiro a jogar)
    const isFirstTurn = state.turnCount === 0 && state.currentPlayerId === state.firstPlayerId;
    if (isFirstTurn) {
      return { 
        success: false, 
        message: "O jogador que começa não pode atacar no primeiro turno. Prossiga para o Fim do Turno."
      };
    }
    
    // Busca o atacante pelo ID de INSTÂNCIA
    const attacker = player.campoMonstro.find(
      (m) => m.instanceId === data.attackerId && m.position === "ATK"
    );

    if (!attacker) {
      return { success: false, message: "Atacante inválido ou em posição de defesa." };
    }

    // 1. IMPEDE ATAQUE MÚLTIPLO
    if (attacker.hasAttacked) {
      console.log(`Monstro ${attacker.nome} já atacou neste turno.`);
      return { success: false, message: "Este monstro já atacou neste turno." };
    }

    const opponentMonsters = opponent.campoMonstro;
    const targetId = data.targetId;

    attacker.hasAttacked = true;

    // 2. ATAQUE DIRETO AO PV (SÓ PODE SE O CAMPO INIMIGO ESTIVER VAZIO)
    if (targetId === "OPPONENT_PV") {
      if (opponentMonsters.length === 0) {
        opponent.pv -= attacker.ataque;
        return { success: true, message: `Ataque direto! Dano: ${attacker.ataque}.` };
      }
      // Não pode atacar diretamente se houver monstros
      return { success: false, message: "Há monstros no campo inimigo. Você deve atacá-los primeiro." };
    }

    // 3. ATAQUE A MONSTRO INIMIGO
    else {
      // Busca o alvo pelo ID de INSTÂNCIA
      const targetIndex = opponentMonsters.findIndex((m) => m.instanceId === targetId);
      const target = opponentMonsters[targetIndex];

      if (targetIndex === -1) {
        return { success: false, message: "Alvo de ataque não encontrado em campo." };
      }

      // Lógica de Batalha (Simplificada, baseada no ATK do atacante)
      let damageToOpponentPV = 0;
      let damageToPlayerPV = 0;
      let attackerDestroyed = false;
      let targetDestroyed = false;

      // ... (Lógica de batalha existente)

      if (target.position === "ATK") {
        if (attacker.ataque > target.ataque) {
          targetDestroyed = true;
          damageToOpponentPV = attacker.ataque - target.ataque;
        } else if (target.ataque > attacker.ataque) {
          attackerDestroyed = true;
          damageToPlayerPV = target.ataque - attacker.ataque;
        } else {
          attackerDestroyed = true;
          targetDestroyed = true;
        }
      } else if (target.position === "DEF") {
        if (attacker.ataque > target.defesa) {
          targetDestroyed = true;
        } else if (target.defesa > attacker.ataque) {
          damageToPlayerPV = target.defesa - attacker.ataque;
        }
      }

      // --- APLICAÇÃO DOS RESULTADOS ---
      if (targetDestroyed) {
        opponent.campoMonstro.splice(targetIndex, 1);
      }
      if (attackerDestroyed) {
        const attackerIndex = player.campoMonstro.findIndex(
          (m) => m.instanceId === data.attackerId
        );
        player.campoMonstro.splice(attackerIndex, 1);
      }

      opponent.pv -= damageToOpponentPV;
      player.pv -= damageToPlayerPV;

      return { success: true, message: "Batalha concluída." };
    }
  }
  // ===============================================

  // Magias/Armadilhas viriam aqui
  return { success: false, message: "Ação não tratada ou inválida." }; // Ação não tratada ou inválida
}

/**
 * Processa as ações geradas pela IA e aplica no estado do jogo.
 */
function processAiActions(state, actions) {
  actions.forEach((action) => {
    // ... (Ações de IA: PLAY_MONSTER e ATTACK - Lógica existente)
    if (action.type === "PLAY_MONSTER") {
      // A IA está usando o ID base no cardId, então mantemos c.id, mas adicionamos o instanceId na criação da carta (em initializeGame)
      const cardIndex = state.opponent.mao.findIndex(
        (c) => c.id === action.cardId
      );
      if (cardIndex !== -1 && state.opponent.campoMonstro.length < 5) {
        const monster = state.opponent.mao.splice(cardIndex, 1)[0];
        monster.position = action.position;
        monster.hasAttacked = false; // Garante que a IA pode atacar se jogar no seu turno
        state.opponent.campoMonstro.push(monster);
      }
    } else if (action.type === "ATTACK") {
      // A IA está usando o instanceId no attackerId, já que as cartas da IA são criadas com ele
      const attacker = state.opponent.campoMonstro.find(
        (m) => m.instanceId === action.attackerId && m.position === "ATK"
      );
      
      // ⭐️ MUDANÇA 3B: Restrição do primeiro turno também para a IA (caso ela seja a primeira)
      const isFirstTurn = state.turnCount === 0 && state.currentPlayerId === 'AI'; 
      if (isFirstTurn) {
        // A IA não deve atacar no turno 0, mesmo se for ela a primeira.
        console.log("IA: Ataque ignorado devido à regra de primeiro turno.");
        return; 
      }
      
      if (attacker && !attacker.hasAttacked) { // Adiciona verificação de ataque
        attacker.hasAttacked = true; // Marca como atacado
        
        if (action.targetId === "PLAYER_PV") {
          // Ataque direto ao PV do jogador
          state.player.pv -= attacker.ataque;
        } else {
          // Lógica de batalha Monstro vs Monstro (Simplificado)
          const target = state.player.campoMonstro.find(
            (m) => m.instanceId === action.targetId
          );
          if (target) {
            // Simplificado: Dano = ATK atacante - DEF alvo (para fins de exemplo)
            state.player.pv -= attacker.ataque - target.defesa; 
            // TODO: Adicionar lógica completa de batalha
          }
        }
      }
    }
  });
}

/**
 * Verifica se a condição de vitória foi atingida (PV <= 0).
 */
function checkWinCondition(state) {
  if (state.player.pv <= 0) {
    return "AI";
  }
  if (state.opponent.pv <= 0) {
    return state.player.userId;
  }
  return null;
}

/**
 * Encerra a partida, calcula a recompensa e notifica o cliente.
 */
function endGame(gameSession, winnerId) {
  const ws = gameSession.playerWs;
  const playerId = gameSession.gameState.player.userId;
  const aiLevel = gameSession.gameState.aiLevel;

  // Limpeza da sessão
  delete activeGames[gameSession.gameId];
  ws.gameId = null;

  if (winnerId === "AI") {
    ws.send(
      JSON.stringify({
        type: "GAME_END",
        winner: "AI",
        message: "Você perdeu. Tente o nível fácil!",
      })
    );
  } else {
    const users = loadUsers();
    const user = users[playerId];

    if (user) {
      const reward = calculateReward(aiLevel);

      // 1. Adiciona a carta à coleção
      const existingCard = user.colecao.find((c) => c.id === reward.cardId);
      if (existingCard) {
        existingCard.copias += 1;
      } else {
        user.colecao.push({ id: reward.cardId, copias: 1 });
      }

      // 2. Adiciona as estrelas
      if (reward.starsType === "Ouro") {
        user.estrelasOuro += reward.starsAmount;
      } else {
        user.estrelasPrata += reward.starsAmount;
      }

      saveUsers(users);

      ws.send(
        JSON.stringify({
          type: "GAME_END",
          winner: playerId,
          message: `Vitória! Você ganhou ${reward.starsAmount} estrelas ${
            reward.starsType
          } e a carta: ${
            CARD_CATALOG.find((c) => c.id === reward.cardId).nome
          }!`,
          reward: {
            cardId: reward.cardId,
            starsType: reward.starsType,
            starsAmount: reward.starsAmount,
          },
        })
      );
    }
  }
}

/**
 * Cria o estado inicial do jogo.
 */
function initializeGame(playerData, aiLevel, gameId) {
  const deckIDs = [...playerData.deckAtual];
  const shuffledDeck = deckIDs.sort(() => Math.random() - 0.5);

  // Simples IA Deck
  const commonCards = CARD_CATALOG.filter((c) => c.raridade === "Comum");
  let aiDeckIDs = [];
  for (let i = 0; i < 20; i++) {
    const card = commonCards[i % commonCards.length];
    if (card) aiDeckIDs.push(card.id);
  }
  const aiShuffledDeck = aiDeckIDs.sort(() => Math.random() - 0.5);

  // NOVO: Função auxiliar para criar uma instância única da carta
  const createCardInstance = (cardId) => {
    const card = CARD_CATALOG.find((c) => c.id === cardId);
    if (!card) return null;

    // Retorna uma cópia da carta com o instanceId
    return {
      ...card,
      instanceId: uuidv4(), // <--- CHAVE DE CORREÇÃO
    };
  };

  const drawHand = (deckIds) => {
    const handIds = deckIds.splice(0, 5);
    // CORREÇÃO: Usa createCardInstance
    return handIds.map(createCardInstance).filter(c => c !== null);
  };

  const getCardObjects = (deckIds) =>
    // CORREÇÃO: Usa createCardInstance
    deckIds.map(createCardInstance).filter(c => c !== null);

  const playerDeckIdsCopy = [...shuffledDeck];
  const aiDeckIdsCopy = [...aiShuffledDeck];
  
  // ⭐️ MUDANÇA 1: Determina quem começa e adiciona turnCount
  // O jogador sempre começa (simplificação para IA vs Jogador)
  const firstPlayerId = playerData.userId; 

  return {
    gameId: gameId,
    aiLevel: aiLevel,
    currentPlayerId: firstPlayerId, // O jogador começa
    phase: "DRAW", // Inicia na fase de Compra
    firstPlayerId: firstPlayerId, // Quem começou a partida
    turnCount: 0, // Inicia em 0. O turno 1 é o turno inicial do primeiro jogador (antes de terminar o ciclo)
    player: {
      userId: playerData.userId,
      pv: 8000,
      // Decks e Mãos agora contêm objetos de carta com instanceId
      deck: getCardObjects(playerDeckIdsCopy.splice(5)),
      mao: drawHand(shuffledDeck),
      campoMonstro: [],
      campoMagia: [],
    },
    opponent: {
      userId: "AI",
      pv: 8000,
      deck: getCardObjects(aiDeckIdsCopy.splice(5)),
      mao: drawHand(aiShuffledDeck),
      campoMonstro: [],
      campoMagia: [],
    },
    history: [],
  };
}

/**
 * Retorna uma versão do estado do jogo segura para ser enviada ao cliente.
 */
function getPublicState(state) {
  return {
    gameId: state.gameId,
    currentPlayerId: state.currentPlayerId,
    phase: state.phase,
    aiLevel: state.aiLevel,
    // ⭐️ MUDANÇA 4: Inclui turnCount e firstPlayerId no estado público para o frontend
    turnCount: state.turnCount, 
    firstPlayerId: state.firstPlayerId, 
    player: {
      pv: state.player.pv,
      deckSize: state.player.deck.length,
      // O jogador vê a própria mão e cartas em campo
      mao: state.player.mao.map((c) => ({
        id: c.id,
        nome: c.nome,
        tipo: c.tipo,
        ataque: c.ataque,
        defesa: c.defesa,
        instanceId: c.instanceId, // <-- CORREÇÃO: Inclui o ID de instância
        imageURL: c.imageURL,
      })),
      campoMonstro: state.player.campoMonstro,
      campoMagia: state.player.campoMagia,
    },
    opponent: {
      pv: state.opponent.pv,
      deckSize: state.opponent.deck.length,
      maoSize: state.opponent.mao.length, // Apenas o tamanho da mão da IA é revelado
      campoMonstro: state.opponent.campoMonstro,
      campoMagia: state.opponent.campoMagia,
    },
  };
}

// ==========================================================
// INICIALIZAÇÃO DO SERVIDOR
// ==========================================================

server.listen(PORT, () => {
  console.log(`Servidor HTTP e WebSocket rodando na porta ${PORT}`);
});