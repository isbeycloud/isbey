// TCMB “Paralarımızı Tanıyalım” afişindeki işaretli ön yüzler.
const banknotes = [200, 100, 50, 20, 10, 5];

export function CashDenominationButtons({ onAdd }: { onAdd: (value: number) => void }) {
  return (
    <div className="cash-denominations" role="group" aria-label="Nakit banknot ekleme">
      {banknotes.map(value => (
        <button key={value} type="button" className="banknote-btn" aria-label={`${value} TL ekle`}
          onClick={() => onAdd(value)}>
          <img src={`/pos/banknotes/try-${value}.webp`} alt="" width={220} height={100} draggable={false} />
          <span>{value} ₺</span>
        </button>
      ))}
    </div>
  );
}
