export type Product = {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  image: string;
  isAvailable: boolean;
  inventoryTracked?: boolean;
  stockQuantity?: number;
  inventoryUnit?: string;
  badge?: string;
  addons?: ProductAddon[];
};

export type ProductAddon = {
  id: string;
  name: string;
  price: number;
};

export type Category = {
  id: string;
  name: string;
  slug: string;
  note: string;
  number: string;
  image: string;
};

export const products: Product[] = [
  {
    id: "golden-fries",
    name: "Golden Hour Fries",
    category: "French Fries",
    description: "Crispy-cut potatoes, sea salt, house seasoning.",
    price: 89,
    image: "https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=900&q=85",
    isAvailable: true,
    badge: "Bestseller",
  },
  {
    id: "shomai-classic",
    name: "Classic Shomai",
    category: "Shomai",
    description: "Steamed to order, with our signature chili garlic.",
    price: 75,
    image: "https://images.unsplash.com/photo-1563245372-f21724e3856d?auto=format&fit=crop&w=900&q=85",
    isAvailable: true,
    badge: "House favorite",
  },
  {
    id: "fish-flat",
    name: "Crispy Fish Flat",
    category: "Fish Flat",
    description: "Golden, flaky, and made for that first crunch.",
    price: 65,
    image: "https://images.unsplash.com/photo-1580476262798-bddd9f4b7369?auto=format&fit=crop&w=900&q=85",
    isAvailable: true,
  },
  {
    id: "kikiam-bites",
    name: "Kikiam Bites",
    category: "Kikiam",
    description: "A familiar street-food favorite, freshly fried.",
    price: 55,
    image: "https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=900&q=85",
    isAvailable: true,
  },
];

export const categories = [
  { id: "french-fries", name: "French Fries", slug: "french-fries", note: "Crispy little comforts", number: "01", image: products[0].image },
  { id: "shomai", name: "Shomai", slug: "shomai", note: "Steamed & satisfying", number: "02", image: products[1].image },
  { id: "fish-flat", name: "Fish Flat", slug: "fish-flat", note: "Golden by the bite", number: "03", image: products[2].image },
  { id: "kikiam", name: "Kikiam", slug: "kikiam", note: "A street-food classic", number: "04", image: products[3].image },
] satisfies Category[];

export const formatPrice = (amount: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 0,
  }).format(amount);
