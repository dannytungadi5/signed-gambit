// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SignedGambit
/// @notice Registry for chess games whose move list is sealed as a hash chain.
///         A game is opened and closed with transactions the player sends from
///         an account with a registered ML-DSA-87 key (EVM window opened by a
///         hybrid-signed native message). The contract recomputes the hash
///         chain on chain, so a stored result always matches its move list.
///         A second, hybrid-signed native transaction anchors the final head
///         in its memo (see README: "SG1:<gameId>:<head>").
contract SignedGambit {
    enum Result { None, Win, Loss, Draw } // from the human player's point of view

    struct Game {
        address player;
        uint64 openedAt;
        uint64 closedAt;
        uint16 plies;
        Result result;
        bytes32 head;
    }

    mapping(bytes32 => Game) public games;
    uint256 public totalGames;
    uint256 public totalClosed;

    event GameOpened(bytes32 indexed gameId, address indexed player, string opponent);
    event GameClosed(bytes32 indexed gameId, address indexed player, Result result, uint16 plies, bytes32 head, uint16[] moves);

    error AlreadyOpen();
    error NotOpen();
    error NotPlayer();
    error NoMoves();
    error BadResult();

    /// @notice Hash chain genesis for a game.
    function genesis(bytes32 gameId, address player) public pure returns (bytes32) {
        return keccak256(abi.encodePacked("SignedGambit/v1", gameId, player));
    }

    /// @notice One link of the chain. A move is packed as from | to << 6 | promo << 12 (squares 0..63, promo 0 none, 1 n, 2 b, 3 r, 4 q).
    function link(bytes32 prev, uint16 move, uint16 ply) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(prev, move, ply));
    }

    /// @notice Head of the chain for a list of moves.
    function headOf(bytes32 gameId, address player, uint16[] memory moves) public pure returns (bytes32 h) {
        h = genesis(gameId, player);
        for (uint16 i = 0; i < moves.length; i++) {
            h = link(h, moves[i], i + 1);
        }
    }

    function openGame(bytes32 gameId, string calldata opponent) external {
        if (games[gameId].openedAt != 0) revert AlreadyOpen();
        games[gameId] = Game(msg.sender, uint64(block.timestamp), 0, 0, Result.None, genesis(gameId, msg.sender));
        totalGames += 1;
        emit GameOpened(gameId, msg.sender, opponent);
    }

    function closeGame(bytes32 gameId, Result result, uint16[] calldata moves) external {
        Game storage g = games[gameId];
        if (g.openedAt == 0 || g.closedAt != 0) revert NotOpen();
        if (g.player != msg.sender) revert NotPlayer();
        if (moves.length == 0) revert NoMoves();
        if (result == Result.None) revert BadResult();
        bytes32 h = genesis(gameId, msg.sender);
        for (uint16 i = 0; i < moves.length; i++) {
            h = link(h, moves[i], i + 1);
        }
        g.head = h;
        g.plies = uint16(moves.length);
        g.result = result;
        g.closedAt = uint64(block.timestamp);
        totalClosed += 1;
        emit GameClosed(gameId, msg.sender, result, g.plies, h, moves);
    }
}
