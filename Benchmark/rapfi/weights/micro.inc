// Inserted inside traceSearch after legal root generation. Only the protocol thread runs here.
if (moveList.size() < 8) throw std::runtime_error("too few candidate moves");
auto microMoves = moveList;
std::sort(microMoves.begin(), microMoves.end());
const auto rootHash = board.zobristKey();
const auto rootEval = Evaluation::evaluate(board, options.rule);
const int count = int(std::min<size_t>(32, microMoves.size()));
for (int i = 0; i < count; ++i) microMoves[i] = microMoves[i * microMoves.size() / count];
const int steps = count * 1024;
using Clock = std::chrono::steady_clock;
for (int rep = -1; rep < 7; ++rep) {
    const int modes = board.evaluator() ? 4 : 3;
    for (int j = 0; j < modes; ++j) {
        const int index = (j + rep + 1) % modes;
        const int kind = !board.evaluator() && index == 2 ? 3 : index;
        const int cycles = kind == 3 && !board.evaluator() ? steps * 32 : steps;
        int64_t checksum = 0;
        const auto start = Clock::now();
        for (int k = 0; k < cycles; ++k) {
            if (kind == 3) {
                checksum += int(Evaluation::evaluate(board, options.rule));
                continue;
            }
            board.move(options.rule, microMoves[k % count]);
            if (kind == 1) checksum += int(Evaluation::evaluate(board, options.rule));
            if (kind == 2) checksum += int(board.evaluator()->evaluateValue(board).value());
            board.undo(options.rule);
        }
        const auto ns = std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-start).count();
        if (board.zobristKey() != rootHash || Evaluation::evaluate(board, options.rule) != rootEval)
            throw std::runtime_error("failed to restore root");
        if (rep >= 0) MESSAGEL("MICRO " << rep << " " << kind << " " << count << " " << cycles << " " << ns << " " << checksum << " " << int(rootEval));
    }
}
MESSAGEL("MICROMOVES " << MovesText{std::vector<Pos>(microMoves.begin(), microMoves.begin()+count)});
