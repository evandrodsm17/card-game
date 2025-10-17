// utils/aiLogic.js
const { CARD_CATALOG } = require('./cardUtils'); // Depende do cardUtils

/**
 * Lógica da IA para decidir o movimento no seu turno.
 * @param {Object} gameState - O estado atual do jogo (activeGames[gameId].gameState).
 * @returns {Array<Object>} Uma lista de ações que a IA irá executar.
 */
function determineAiActions(gameState) {
    const opponent = gameState.opponent;
    const player = gameState.player;
    const actions = [];
    
    // --- 1. FASE DE COMPRA ---
    if (opponent.deck.length > 0) {
        // A IA compra uma carta e ela é adicionada à sua mão (esta lógica deve ser feita antes de chamar esta função)
        actions.push({ type: 'DRAW_CARD' });
    }

    // --- 2. FASE PRINCIPAL 1: JOGAR CARTAS ---
    
    // Encontra o monstro com maior ataque na mão da IA que ainda não foi jogado
    const monsterToPlay = opponent.mao
        .filter(c => c.tipo === 'Monstro' && opponent.campoMonstro.length < 5)
        .sort((a, b) => b.ataque - a.ataque)[0];

    if (monsterToPlay) {
        actions.push({ 
            type: 'PLAY_MONSTER', 
            cardId: monsterToPlay.id, 
            position: 'ATK' // Joga sempre em Posição de Ataque
        });
    }

    // --- 3. FASE DE BATALHA: ATACAR ---
    
    // A IA ataca com todos os monstros que estão no campo em modo ATK
    opponent.campoMonstro.filter(m => m.position === 'ATK').forEach(aiMonster => {
        actions.push({ 
            type: 'ATTACK', 
            attackerId: aiMonster.id, 
            targetId: player.campoMonstro.length > 0 
                ? player.campoMonstro[0].id // Ataca o primeiro monstro do oponente
                : 'PLAYER_PV' // Se não houver monstros, ataca o PV do jogador
        });
    });

    // --- 4. FASE FINAL: ENCERRAR O TURNO ---
    actions.push({ type: 'END_TURN' });

    return actions;
}

/**
 * Calcula a recompensa ao vencer a IA.
 * @param {string} aiLevel - Nível da IA ('Fácil', 'Médio', 'Difícil').
 * @returns {Object} { cardId: string, starsType: 'Prata'|'Ouro', starsAmount: number }
 */
function calculateReward(aiLevel) {
    let rewardRarity = 'Comum';
    let starsType = 'Prata';
    let starsAmount = 1;

    switch (aiLevel) {
        case 'DIFICIL':
            rewardRarity = 'Super Rara';
            starsType = 'Ouro';
            starsAmount = 3;
            break;
        case 'MEDIO':
            rewardRarity = 'Rara';
            starsType = 'Prata';
            starsAmount = 2;
            break;
        case 'FACIL':
        default:
            // Já definido
            break;
    }
    
    // Seleciona uma carta aleatória da raridade de recompensa
    const possibleCards = CARD_CATALOG.filter(c => c.raridade === rewardRarity);
    const awardedCardId = possibleCards.length > 0 
        ? possibleCards[Math.floor(Math.random() * possibleCards.length)].id
        : CARD_CATALOG.find(c => c.raridade === 'Comum').id; // Fallback

    return { 
        cardId: awardedCardId, 
        starsType, 
        starsAmount 
    };
}

module.exports = {
    determineAiActions,
    calculateReward
};