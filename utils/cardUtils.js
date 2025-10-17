// utils/cardUtils.js
const fs = require('fs');
const path = require('path');

// Carrega o catálogo de cartas
const CARD_CATALOG = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../data/cards.json'), 'utf8')
);

// Define o número máximo de cópias por carta no deck/coleção inicial
const MAX_COPIES_PER_CARD = 10; 

/**
 * Distribui 20 cartas aleatórias para um novo jogador.
 * A distribuição garante um deck de 20 cartas, respeitando o limite de cópias por carta.
 * @returns {Array<string>} Um array com os IDs das 20 cartas iniciais do deck.
 */
function getInitialDeck() {
    const deckSize = 20;
    const cardPool = CARD_CATALOG;
    const initialDeck = [];
    const copyCount = {}; // Objeto para rastrear quantas cópias de cada carta já foram adicionadas

    // 1. Inicializa o contador de cópias
    cardPool.forEach(card => {
        copyCount[card.id] = 0;
    });

    // 2. Loop para selecionar 20 cartas
    while (initialDeck.length < deckSize) {
        // Seleciona uma carta aleatória do catálogo
        const randomIndex = Math.floor(Math.random() * cardPool.length);
        const selectedCard = cardPool[randomIndex];
        const cardId = selectedCard.id;

        // Verifica se adicionar essa carta não viola o limite de cópias
        if (copyCount[cardId] < MAX_COPIES_PER_CARD) {
            initialDeck.push(cardId);
            copyCount[cardId]++;
        }

        // Medida de segurança caso o catálogo seja muito pequeno (improvável com 20)
        if (cardPool.length * MAX_COPIES_PER_CARD < deckSize) {
             // Se não for possível formar um deck de 20, pare ou adicione um tratamento de erro.
             // Para este caso inicial, vamos assumir que há cartas suficientes.
        }
    }

    return initialDeck; // Array de 20 IDs de carta
}

/**
 * Gera a coleção inicial do usuário (usando as 20 cartas do deck, 
 * mas organizadas por cópias para o armazenamento no `users.json`).
 * @param {Array<string>} deckIds - Array de 20 IDs de carta.
 * @returns {Array<Object>} Coleção formatada.
 */
function generateInitialCollection(deckIds) {
    const collection = {};
    deckIds.forEach(id => {
        collection[id] = (collection[id] || 0) + 1;
    });

    // Converte o objeto para o formato de array desejado no users.json
    return Object.keys(collection).map(id => ({
        id: id,
        copias: collection[id]
    }));
}


module.exports = {
    getInitialDeck,
    generateInitialCollection,
    CARD_CATALOG // Exporta para futuras referências
};